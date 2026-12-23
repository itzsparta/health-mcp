-- App Muscu : note fixe par exercice (réglage machine, placement des pieds…).
ALTER TABLE exercise ADD COLUMN notes TEXT NOT NULL DEFAULT '';
