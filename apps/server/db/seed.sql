-- generado por tools/build-tazos (no editar)
INSERT INTO tazo_defs(id,name,series,rarity,weight,image_url) VALUES
('sample-luffy','Monkey D. Luffy','One Piece','legendary',1,'/tazos/sample-luffy.png'),
('sample-goku','Son Goku','Dragon Ball','mythic',1,'/tazos/sample-goku.png'),
('sample-naruto','Naruto Uzumaki','Naruto','epic',2,'/tazos/sample-naruto.png'),
('sample-sakura','Sakura Haruno','Naruto','rare',3,'/tazos/sample-sakura.png'),
('sample-ichigo','Ichigo Kurosaki','Bleach','rare',3,'/tazos/sample-ichigo.png'),
('sample-usopp','Usopp','One Piece','uncommon',4,'/tazos/sample-usopp.png'),
('sample-krillin','Krillin','Dragon Ball','uncommon',4,'/tazos/sample-krillin.png'),
('sample-konan','Konan','Naruto','common',6,'/tazos/sample-konan.png'),
('sample-yamcha','Yamcha','Dragon Ball','common',6,'/tazos/sample-yamcha.png'),
('sample-brook','Brook','One Piece','common',6,'/tazos/sample-brook.png')
ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, series=EXCLUDED.series, rarity=EXCLUDED.rarity, weight=EXCLUDED.weight, image_url=EXCLUDED.image_url;
