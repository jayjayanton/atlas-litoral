import csv
import gzip
import json
import tempfile
import unittest
from pathlib import Path

from build_guayaquil_professional_profiles import (
    census_occupation_zones, publish_cells, income_zone_2000, pilot
)


class GuayaquilOccupationsTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.csv = self.root / "census.csv"
        fields = ["I01","I02","I03","I04","I05","P03","ID_HOG",
                  "CONDACT1","GRUPO1","RAMA1"]
        with self.csv.open("w",encoding="utf-8",newline="") as f:
            writer=csv.DictWriter(f,fieldnames=fields,delimiter=";")
            writer.writeheader()
            for zone, count in [("001",70),("002",45),("003",42)]:
                for i in range(count):
                    occupation=("2" if i<22 and zone=="001" else
                         "1" if i<12 else "3" if i<25 else "5")
                    if zone=="002" and i>=8:occupation="5"
                    industry="17" if occupation=="2" and i<12 else "7"
                    writer.writerow(dict(I01="09",I02="01",I03="50",
                        I04=zone,I05="001",P03="34",ID_HOG=f"090150{zone}{i:06d}",
                        CONDACT1="2",GRUPO1=occupation,RAMA1=industry))
            # A person in an existing professional household must NOT add another household.
            writer.writerow(dict(I01="09",I02="01",I03="50",I04="001",I05="001",
                P03="45",ID_HOG="090150001000000",CONDACT1="2",GRUPO1="2",RAMA1="17"))
            writer.writerow(dict(I01="24",I02="01",I03="50",I04="001",I05="001",
                P03="35",ID_HOG="outsider",CONDACT1="2",GRUPO1="2",RAMA1="17"))

    def tearDown(self):
        self.temp.cleanup()

    def test_counts_and_suppression(self):
        codes={"090150001","090150002","090150003"}
        zones,total,matched=census_occupation_zones(self.csv,codes)
        self.assertEqual((total,matched),(159,158))
        out=publish_cells(zones)
        self.assertEqual(out["090150001"]["households"],70)
        self.assertEqual(out["090150001"]["professionalHouseholds"],22)
        self.assertEqual(out["090150001"]["professionals"],23)
        self.assertEqual(out["090150001"]["healthProfessionalHouseholds"],12)
        self.assertIsNone(out["090150002"]["professionalHouseholds"])
        self.assertEqual(len(out),3)
        self.assertNotIn("_homes",json.dumps(out))
        self.assertNotIn("090150001000000",json.dumps(out))

    def test_high_income_pilot_is_only_an_association(self):
        output={"090150001":{"households":70,"employed":71,"professionalHouseholds":22},
                "090150002":{"households":45,"employed":45,"professionalHouseholds":10},
                "090150003":{"households":42,"employed":42,"professionalHouseholds":15}}
        incomes={z:{"eligible":200,"highIncomeShare":sh,"estimatedHighIncome":sh*200}
                 for z,sh in [("090150001",.20),("090150002",.06),("090150003",.10)]}
        study=pilot(output,incomes)
        self.assertEqual(study["nComparableZones"],1) # the other two zones have <50 employed
        self.assertIsNone(study["pearsonProfessionalHouseholdShareVsModeled2000IncomeShare"])
        self.assertIn("NOT external validation",study["methodology"])

    def test_income_zone_uses_existing_age_strata_not_occupation(self):
        sector_dir=self.root/"sectors"
        sector_dir.mkdir()
        sample={"090150001":[["001",[1,1,1,1,20,30,10,40],[]]],
                "090150002":[["001",[1,1,1,1,10,30,20,40],[]]]}
        with gzip.open(sector_dir/"0901-0.json.gz","wt",encoding="utf-8") as f:
            json.dump(sample,f)
        index={"provinces":{"09":[{"shares":[0,0,0,0,n]}
             for n in [.02,.04,.06,.08]]},
             "zones":{"090150001":["0901-0.json.gz",0,0,0,0],
                      "090150002":["0901-0.json.gz",0,0,0,0]}}
        values=income_zone_2000(index,sector_dir)
        self.assertAlmostEqual(values["090150001"]["estimatedHighIncome"],
            20*.02+30*.04+10*.06+40*.08)


if __name__=="__main__":
    unittest.main(verbosity=2)
