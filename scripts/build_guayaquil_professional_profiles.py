#!/usr/bin/env python3
"""Aggregate public INEC CPV 2022 *population* microdata into zone-only profiles.

Never write person/household IDs or individual records. Source CSV is processed
locally on a temporary CI runner and discarded. Public data contain only zone
aggregates with small-category cells suppressed (<10). No physician counts:
GRUPO1=2 and RAMA1=17 are broader than medical doctors.
"""
import argparse
import csv
import gzip
import hashlib
import json
import math
from collections import defaultdict
from pathlib import Path
from statistics import mean

EXPECTED_MD5 = "86da4eb4b4ccebddaf22ba4f53c7e4d4"
SOURCE = "https://zenodo.org/records/20943520"
GUIDE = "https://www.censoecuador.gob.ec/wp-content/uploads/2024/12/GUIA_BASE_CPV_2022.pdf"
SUPPRESS = 10


def empty():
    return {
        "residents": 0, "employed": 0, "occupationKnown": 0,
        "managers": 0, "professionals": 0, "technicians": 0,
        "healthIndustry": 0, "healthProfessionals": 0,
        "_homes": set(), "_profHomes": set(), "_managerHomes": set(),
        "_technicalHomes": set(), "_healthHomes": set(), "_healthProfHomes": set()
    }


def census_occupation_zones(csv_path, valid_zones):
    rows = defaultdict(empty)
    total_records = 0
    filtered_records = 0
    with open(csv_path, "r", encoding="utf-8-sig", newline="") as file:
        reader = csv.DictReader(file, delimiter=";")
        required = {
            "I01", "I02", "I03", "I04", "I05", "P03", "ID_HOG",
            "CONDACT1", "GRUPO1", "RAMA1"
        }
        missing = required - set(reader.fieldnames or [])
        if missing:
            raise ValueError("Missing required official census fields: " + repr(sorted(missing)))
        for entry in reader:
            total_records += 1
            # Official census residence code: provincia/cantón/parroquia/zona.
            if (entry["I01"], entry["I02"], entry["I03"]) != ("09", "01", "50"):
                continue
            z = entry["I01"] + entry["I02"] + entry["I03"] + entry["I04"]
            if z not in valid_zones:
                continue
            filtered_records += 1
            record = rows[z]
            record["residents"] += 1
            home = entry["ID_HOG"].strip()
            if home:
                record["_homes"].add(home)
            age = entry["P03"]
            if not age.isdigit() or int(age) < 15 or entry["CONDACT1"] != "2":
                continue
            record["employed"] += 1
            occupation = entry["GRUPO1"].strip()
            industry = entry["RAMA1"].strip()
            if occupation.isdigit() and int(occupation) <= 9:
                record["occupationKnown"] += 1
            if occupation == "1":
                record["managers"] += 1
                if home: record["_managerHomes"].add(home)
            if occupation == "2":
                record["professionals"] += 1
                if home: record["_profHomes"].add(home)
            if occupation == "3":
                record["technicians"] += 1
                if home: record["_technicalHomes"].add(home)
            if industry == "17":
                record["healthIndustry"] += 1
                if home: record["_healthHomes"].add(home)
                if occupation == "2":
                    record["healthProfessionals"] += 1
                    if home: record["_healthProfHomes"].add(home)
    return rows, total_records, filtered_records


def publish_cells(data, threshold=SUPPRESS):
    out = {}
    for zone, x in data.items():
        if x["employed"] < 30 or len(x["_homes"]) < 30:
            continue
        obj = {
            "residents": x["residents"],
            "households": len(x["_homes"]),
            "employed": x["employed"],
            "occupationKnown": x["occupationKnown"],
        }
        for k in ["managers", "professionals", "technicians",
                  "healthIndustry", "healthProfessionals"]:
            obj[k] = x[k] if x[k] >= threshold else None
        for key, raw in [
            ("professionalHouseholds", "_profHomes"),
            ("managerHouseholds", "_managerHomes"),
            ("technicalHouseholds", "_technicalHomes"),
            ("healthIndustryHouseholds", "_healthHomes"),
            ("healthProfessionalHouseholds", "_healthProfHomes"),
        ]:
            count = len(x[raw])
            obj[key] = count if count >= threshold else None
        out[zone] = obj
    return dict(sorted(out.items()))


def income_zone_2000(index, root):
    age_refs = index["provinces"]["09"]
    zone_files = defaultdict(list)
    for z, location in index["zones"].items():
        if z.startswith("090150"):
            zone_files[location[0]].append(z)
    result = {}
    for filename, zones in zone_files.items():
        with gzip.open(root / filename, "rt", encoding="utf-8") as f:
            data = json.load(f)
        for z in zones:
            population = data.get(z, [])
            counts = [0, 0, 0, 0]
            for row in population:
                for i, n in enumerate(row[1][4:8]):
                    counts[i] += n
            n = sum(counts)
            if not n:
                continue
            est = sum(nage * age_refs[i]["shares"][4] for i, nage in enumerate(counts))
            result[z] = {"eligible": n, "estimatedHighIncome": est, "highIncomeShare": est/n}
    return result


def pearson(xs, ys):
    if len(xs) < 3:
        return None
    mx, my = mean(xs), mean(ys)
    xx = sum((x-mx)**2 for x in xs)
    yy = sum((y-my)**2 for y in ys)
    if xx <= 0 or yy <= 0:
        return None
    return sum((x-mx)*(y-my) for x,y in zip(xs,ys)) / math.sqrt(xx*yy)


def ranks(xs):
    order = sorted(range(len(xs)), key=lambda i: xs[i])
    out = [None]*len(xs)
    j = 0
    while j < len(order):
        k = j+1
        while k < len(order) and xs[order[k]] == xs[order[j]]:
            k += 1
        rank = (j + k - 1)/2 + 1
        for q in range(j,k):out[order[q]] = rank
        j = k
    return out


def pilot(zones, income):
    pairs = []
    for z,x in zones.items():
        y = income.get(z)
        # Keep denominators explicit: surveyed income is a HOUSEHOLD share;
        # professional share is based on residents with jobs, not salaries.
        if (not y or y["eligible"] < 100 or x["employed"] < 50 or
            x["professionalHouseholds"] is None or x["households"] < 50):
            continue
        pro_share = x["professionalHouseholds"]/x["households"]
        pairs.append((z, pro_share, y["highIncomeShare"], x["professionalHouseholds"],
                      y["estimatedHighIncome"], x["households"], y["eligible"]))
    xs = [p[1] for p in pairs]
    ys = [p[2] for p in pairs]
    n = len(pairs)
    top_prof = sorted(pairs, key=lambda p:p[1], reverse=True)[:10]
    top_inc = sorted(pairs, key=lambda p:p[2], reverse=True)[:10]
    return {
        "nComparableZones": n,
        "pearsonProfessionalHouseholdShareVsModeled2000IncomeShare": pearson(xs, ys),
        "spearmanProfessionalHouseholdShareVsModeled2000IncomeShare":
            pearson(ranks(xs),ranks(ys)) if n>=3 else None,
        "top10Overlap": len({p[0] for p in top_prof}&{p[0] for p in top_inc}),
        "top10ProfessionalZoneCodes": [p[0] for p in top_prof],
        "top10ModeledHighIncomeZoneCodes": [p[0] for p in top_inc],
        "methodology": (
            "Descriptive association, NOT external validation: the local income share is "
            "itself an age-conditioned estimate from provincial ENIGHUR, not observed zone income. "
            "Professional households are directly counted from 2022 census occupations. "
            "No doctor counts or high-income-professional joint counts are inferred."
        )
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("census_csv")
    ap.add_argument("--index", default="docs/data/sectors/index.json")
    ap.add_argument("--sector-directory", default="docs/data/sectors")
    ap.add_argument("--output", default="docs/data/occupation-guayaquil-zones-2022.json")
    ap.add_argument("--require-md5", action="store_true")
    args = ap.parse_args()

    if args.require_md5:
        digest = hashlib.md5()
        with open(args.census_csv, "rb") as f:
            for chunk in iter(lambda:f.read(4*1024*1024),b""):
                digest.update(chunk)
        if digest.hexdigest() != EXPECTED_MD5:
            raise ValueError(f"Source MD5 mismatch; got {digest.hexdigest()} expected {EXPECTED_MD5}")
    index = json.loads(Path(args.index).read_text())
    valid = set(index["zones"])
    zones, total, matching = census_occupation_zones(args.census_csv, valid)
    published = publish_cells(zones)
    income = income_zone_2000(index, Path(args.sector_directory))
    study = pilot(published, income)
    out = {
        "metadata": {
            "description": "Aggregate Guayaquil census-zone professional residence profiles",
            "status": "observed_occupation_counts_with_derived_household_flags",
            "period": "2022",
            "census": "VIII Censo de Población y VII de Vivienda, Ecuador 2022",
            "origin": SOURCE,
            "officialGuide": GUIDE,
            "sourceMd5": EXPECTED_MD5,
            "sourceIntegrityValidated": args.require_md5,
            "geo": "INEC 9-digit zones within Guayaquil census parish 090150",
            "note": "Occupations are NOT salaries. GRUPO1=2 professionals, RAMA1=17 health/social work; doctors cannot be isolated.",
            "suppression": "Category counts below 10 hidden; zones with <30 employed or <30 households omitted.",
            "allCensusPopulationRows": total,
            "GuayaquilParishRowsInMappedZones": matching,
            "mappedZonesBeforeSuppression": len(zones),
            "publishedZones": len(published),
            "pilot": study
        },
        "zones": published
    }
    path=Path(args.output)
    path.parent.mkdir(parents=True,exist_ok=True)
    path.write_text(json.dumps(out,ensure_ascii=False,separators=(",",":")),encoding="utf-8")
    print(json.dumps({"file":str(path),"bytes":path.stat().st_size,
      "GuayaquilParishRowsInMappedZones":matching,"publishedZones":len(published),"pilot":study},
      ensure_ascii=False))


if __name__ == "__main__":
    main()
