import unittest

from spareto_single import brand_matches


class BrandMatchingTests(unittest.TestCase):
    def test_brand_in_heading_or_product_path(self):
        self.assertTrue(brand_matches("MANN-FILTER", "Air filter", "https://spareto.com/products/mann-filter-c123/c123"))
        self.assertTrue(brand_matches("MAHLE", "MAHLE LX-61 Air filter", "https://spareto.com/products/filter/lx-61"))

    def test_unrelated_brand_is_rejected(self):
        self.assertFalse(brand_matches("MAHLE", "MAHLEK filter", "https://spareto.com/products/other/lx-61"))
        self.assertFalse(brand_matches("", "Air filter", "https://spareto.com/products/filter/lx-61"))


if __name__ == "__main__":
    unittest.main()
