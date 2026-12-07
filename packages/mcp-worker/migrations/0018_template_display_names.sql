-- Keep the original name column as the immutable series key used by the existing version constraint.
ALTER TABLE sales_templates ADD COLUMN display_name TEXT;
UPDATE sales_templates SET display_name = name;
