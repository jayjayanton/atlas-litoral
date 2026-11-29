import unittest
from calibrate_professional_income import Home,major_group,fold_for,fit,prob,validate,project

class TestCalibration(unittest.TestCase):
    def test_coding(self):
        self.assertEqual(major_group('2','major'),2)
        self.assertEqual(major_group('2211','ciuo4'),2)
        self.assertEqual(major_group('1211','ciuo4'),1)
        self.assertIsNone(major_group('9999','ciuo4'))
        with self.assertRaises(ValueError):major_group('2211','major')
    def test_nested_holdout(self):
        rows=[]
        # Synthetic, intentionally strong occupation signal. Age is uninformative.
        for i in range(500):
            group=(i//5)%2==0
            rows.append(Home('09',(i//10)%4,group,4500 if group else 800,1.,i%5))
        model=validate(rows)
        self.assertEqual(sum(model['folds'].values()),500)
        self.assertTrue(model['adopt'])
        self.assertGreater(model['occupationWeight'],0)
        self.assertLess(model['thresholdMetrics']['1900']['enhancedBrier'],model['thresholdMetrics']['1900']['baselineBrier'])
        self.assertTrue(model['thresholdMetrics']['3600']['passed'])
        high=project({'professionalHouseholds':80,'households':100},.5,model,1900)
        low=project({'professionalHouseholds':10,'households':100},.5,model,1900)
        self.assertGreater(high,low)
        self.assertIsNone(project({'professionalHouseholds':None,'households':100},.5,model,1900))
        self.assertIsNone(project({'professionalHouseholds':80,'households':100},.5,model,1950))
    def test_weighted_probability(self):
        rows=[Home('09',0,False,500,1.,0),Home('09',0,True,3000,3.,1)]
        m=fit(rows,(1900,))
        self.assertAlmostEqual(prob(rows[1],m,0,0.),.75)
        self.assertAlmostEqual(prob(rows[1],m,0,1.),1.)
        self.assertAlmostEqual(prob(rows[1],m,0,.5),.875)
    def test_cluster_deterministic(self):
        self.assertEqual(fold_for('09','cluster-a'),fold_for('09','cluster-a'))
if __name__=='__main__':unittest.main()
