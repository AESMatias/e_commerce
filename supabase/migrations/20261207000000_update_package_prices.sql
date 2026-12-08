-- Updated package prices and ~30% whole-dollar deposits. seed.sql has the same values.
update public.service_packages as p
set
  price_cents   = v.price_cents,
  deposit_cents = v.deposit_cents
from (values
  ('corporate-website-starter',       15000,  4500),
  ('corporate-website-growth',        25000,  7500),
  ('corporate-website-scale',         45000, 13500),
  ('ecommerce-store-starter',         25000,  7500),
  ('ecommerce-store-growth',          45000, 13500),
  ('ecommerce-store-scale',           95000, 28500),
  ('automation-bots-starter',         10000,  3000),
  ('automation-bots-growth',          25000,  7500),
  ('automation-bots-scale',           55000, 16500),
  ('custom-scripts-scraping-starter',  8000,  2500),
  ('custom-scripts-scraping-growth',  15000,  4500),
  ('custom-scripts-scraping-scale',   35000, 10500),
  ('data-science-analytics-starter',  15000,  4500),
  ('data-science-analytics-growth',   30000,  9000),
  ('data-science-analytics-scale',    65000, 19500)
) as v(slug, price_cents, deposit_cents)
where p.slug = v.slug;
