ALTER TABLE banners ADD COLUMN color text CHECK (color ~ '^#[0-9A-Fa-f]{6}$');
