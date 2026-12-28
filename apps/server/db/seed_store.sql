INSERT INTO store_items(id,kind,name,price_cents,payload) VALUES
 ('frame_gold','tazo_frame','Marco Dorado',299,'{}'), ('frame_neon','tazo_frame','Marco Neón',299,'{}'),
 ('bg_sakura','profile_bg','Fondo Sakura',199,'{}'), ('bundle_5','pack_bundle','5 sobres',199,'{"packs":5}'),
 ('sub_pass','subscription','Aguro Pass (tope 15)',499,'{"tier":"pass"}'), ('sub_pass_plus','subscription','Aguro Pass+ (tope 20)',799,'{"tier":"pass_plus"}')
ON CONFLICT (id) DO NOTHING;
INSERT INTO seasons(id,name,starts_at,ends_at) VALUES (1,'Temporada 1', date_trunc('month', now()), date_trunc('month', now()) + interval '1 month') ON CONFLICT DO NOTHING;
INSERT INTO pass_tiers(season_id,tier_no,track,wins_needed,reward_type,reward_ref) VALUES
 (1,1,'free',3,'packs','1'), (1,1,'premium',3,'packs','3'),
 (1,2,'free',10,'packs','2'), (1,2,'premium',10,'cosmetic','frame_gold'),
 (1,3,'free',25,'packs','3'), (1,3,'premium',25,'tazo','sample-goku')
ON CONFLICT DO NOTHING;
