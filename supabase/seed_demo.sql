-- Unbrick Deterministic Read-Only Recruiter Demo Seed
-- Idempotent: safe to re-run repeatedly via fixed UUIDs and ON CONFLICT DO NOTHING / DO UPDATE.
-- All demo rows are scoped to DEMO_USER_ID ('00000000-0000-0000-0000-000000000001') with is_demo = true.

-- 0. Ensure demo user_settings exists (never mutates auth.users passwords)
insert into public.user_settings (user_id, is_demo)
values ('00000000-0000-0000-0000-000000000001'::uuid, true)
on conflict (user_id) do nothing;

-- 1. Demo Watchlists (4 multi-source rules across ebay, shopgoodwill, gsa_auctions)
insert into public.watchlists (
  id, user_id, name, source, category, query_text, external_category_id, max_ask_price, exclude_keywords, is_active, last_polled_at, is_demo
) values
  (
    '10000000-0000-4000-8000-000000000001'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    'ThinkPad T14 / X1 Modular Screen & Battery',
    'ebay',
    'laptop',
    'ThinkPad (T14,X1) -bios -locked -board',
    '177',
    180.00,
    array['bios', 'computrace', 'box only'],
    true,
    now() - interval '25 minutes',
    true
  ),
  (
    '10000000-0000-4000-8000-000000000002'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    'RTX 3070 / 3080 Fan & Thermal Candidates',
    'ebay',
    'pc_gpu',
    'RTX (3070,3080) -box -shroud -waterblock',
    '27386',
    200.00,
    array['code 43', 'artifact', 'box only'],
    true,
    now() - interval '25 minutes',
    true
  ),
  (
    '10000000-0000-4000-8000-000000000003'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    'ShopGoodwill Console & Handheld Lots',
    'shopgoodwill',
    'console',
    'PlayStation 5 OR Nintendo Switch OLED',
    '7',
    190.00,
    array['empty box', 'controller only'],
    true,
    now() - interval '50 minutes',
    true
  ),
  (
    '10000000-0000-4000-8000-000000000004'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    'GSA Surplus Mirrorless & AV Receivers',
    'gsa_auctions',
    'audio',
    'Denon AVR OR Sony Alpha',
    null,
    250.00,
    array['pallet', 'broken lens'],
    true,
    now() - interval '2 hours',
    true
  )
on conflict (id) do nothing;

-- 2. Shared Market Comp Cache (Demo SKUs)
insert into public.comp_cache (
  sku_key, category, query_used, sample_size, non_boa_count,
  working_median_price, working_p25_price, working_p75_price, part_out_floor_est,
  raw_comp_stats, source_provider, fetched_at, expires_at
) values
  (
    'laptop::lenovo_thinkpad_t14_gen2_i5',
    'laptop',
    'Lenovo ThinkPad T14 Gen 2 i5 16GB',
    42, 36,
    320.00, 290.00, 355.00, 120.31,
    '{"usageRemaining": 71, "compIqrRatio": 0.2031, "boaRatio": 0.1429}'::jsonb,
    'soldcomps', now() - interval '1 day', now() + interval '365 days'
  ),
  (
    'pc_gpu::asus_rog_strix_rtx_3080_10gb',
    'pc_gpu',
    'ASUS ROG Strix RTX 3080 10GB',
    38, 31,
    410.00, 385.00, 445.00, 165.64,
    '{"usageRemaining": 71, "compIqrRatio": 0.1463, "boaRatio": 0.1842}'::jsonb,
    'soldcomps', now() - interval '1 day', now() + interval '365 days'
  ),
  (
    'phone_tablet::apple_iphone_14_128gb_unlocked',
    'phone_tablet',
    'Apple iPhone 14 128GB Unlocked',
    54, 48,
    420.00, 390.00, 450.00, 150.00,
    '{"usageRemaining": 71, "compIqrRatio": 0.1429, "boaRatio": 0.1111}'::jsonb,
    'soldcomps', now() - interval '2 days', now() + interval '365 days'
  ),
  (
    'console::sony_playstation_5_disc',
    'console',
    'Sony PlayStation 5 Disc Edition',
    46, 40,
    365.00, 340.00, 390.00, 145.00,
    '{"usageRemaining": 71, "compIqrRatio": 0.1370, "boaRatio": 0.1304}'::jsonb,
    'soldcomps', now() - interval '2 days', now() + interval '365 days'
  ),
  (
    'camera::sony_alpha_a7_iii_body',
    'camera',
    'Sony Alpha a7 III Mirrorless Body',
    24, 19,
    980.00, 910.00, 1060.00, 340.00,
    '{"usageRemaining": 71, "compIqrRatio": 0.1531, "boaRatio": 0.2083}'::jsonb,
    'soldcomps', now() - interval '3 days', now() + interval '365 days'
  ),
  (
    'audio::denon_avr_s760h',
    'audio',
    'Denon AVR-S760H 7.2 Receiver',
    29, 25,
    295.00, 265.00, 325.00, 110.00,
    '{"usageRemaining": 71, "compIqrRatio": 0.2034, "boaRatio": 0.1379}'::jsonb,
    'soldcomps', now() - interval '2 days', now() + interval '365 days'
  ),
  (
    'laptop::lenovo_thinkpad_x1_carbon_gen9',
    'laptop',
    'Lenovo ThinkPad X1 Carbon Gen 9',
    33, 28,
    450.00, 410.00, 495.00, 160.00,
    '{"usageRemaining": 71, "compIqrRatio": 0.1889, "boaRatio": 0.1515}'::jsonb,
    'soldcomps', now() - interval '3 days', now() + interval '365 days'
  ),
  (
    'console::nintendo_switch_oled',
    'console',
    'Nintendo Switch OLED Console',
    51, 44,
    235.00, 215.00, 255.00, 92.00,
    '{"usageRemaining": 71, "compIqrRatio": 0.1702, "boaRatio": 0.1373}'::jsonb,
    'soldcomps', now() - interval '2 days', now() + interval '365 days'
  ),
  (
    'phone_tablet::apple_ipad_air_5_64gb',
    'phone_tablet',
    'Apple iPad Air 5th Gen 64GB',
    31, 27,
    360.00, 330.00, 390.00, 128.00,
    '{"usageRemaining": 71, "compIqrRatio": 0.1667, "boaRatio": 0.1290}'::jsonb,
    'soldcomps', now() - interval '3 days', now() + interval '365 days'
  )
on conflict (sku_key) do nothing;

-- 3. Shared iFixit Guide Attribution Cache (Runtime Workbench Only)
insert into public.ifixit_guide_cache (
  guide_id, device_query, title, category_name, difficulty, time_required_sec,
  guide_url, tools, parts, steps, fetched_at, expires_at
) values
  (
    900101,
    'Lenovo ThinkPad T14 Gen 2',
    'Lenovo ThinkPad T14 Gen 2 Screen Replacement',
    'Lenovo ThinkPad Laptop',
    'Moderate',
    2700,
    'https://www.ifixit.com/Guide/Lenovo+ThinkPad+T14+Gen+3+Screen+Replacement/187743',
    '[
      {"text": "Phillips #0 Screwdriver", "url": "https://www.ifixit.com/Store/Tools/Phillips-0-Screwdriver/IF145-006"},
      {"text": "iFixit Opening Pick", "url": "https://www.ifixit.com/Store/Tools/iFixit-Opening-Picks-Set-of-6/IF145-123"},
      {"text": "Spudger", "url": "https://www.ifixit.com/Store/Tools/Spudger/IF145-002"}
    ]'::jsonb,
    '[{"text": "14 inch FHD IPS eDP Panel", "url": "https://www.ifixit.com/Parts"}]'::jsonb,
    '[
      {"stepid": 9001011, "orderby": 1, "title": "Disable internal battery in BIOS", "lines": [{"text_raw": "Boot to BIOS Config -> Power -> Disable Built-in Battery before opening chassis."}]},
      {"stepid": 9001012, "orderby": 2, "title": "Loosen captive bottom cover screws", "lines": [{"text_raw": "Loosen all captive Phillips #0 screws and unclip the rear base cover edges."}]},
      {"stepid": 9001013, "orderby": 3, "title": "Disconnect internal battery connector", "lines": [{"text_raw": "Use a nylon spudger to lift the internal battery connector vertically from the motherboard."}]},
      {"stepid": 9001014, "orderby": 4, "title": "Unclip front display bezel & remove LCD", "lines": [{"text_raw": "Slide an opening pick carefully along the bezel perimeter and pull adhesive stretch strips cleanly."}]},
      {"stepid": 9001015, "orderby": 5, "title": "Seat 30-pin eDP latch & test POST", "lines": [{"text_raw": "Align the 30-pin eDP connector squarely, close the metal locking bail, and verify backlight before adhesive."}]}
    ]'::jsonb,
    now() - interval '1 day',
    now() + interval '365 days'
  ),
  (
    900102,
    'ASUS ROG Strix RTX 3080',
    'ASUS ROG Strix GeForce RTX 3080 Fan Replacement',
    'PC Graphics Card',
    'Moderate',
    3000,
    'https://www.ifixit.com/Guide/Replacing+the+thermal+paste+on+a+graphics+card/150355',
    '[
      {"text": "Phillips #00 Screwdriver", "url": "https://www.ifixit.com/Store/Tools/Phillips-00-Screwdriver/IF145-005"},
      {"text": "Isopropyl Alcohol 99%", "url": "https://www.ifixit.com/Tools"},
      {"text": "Thermal Paste", "url": "https://www.ifixit.com/Tools"}
    ]'::jsonb,
    '[{"text": "Triple Axial-Tech 90mm GPU Fan Kit", "url": "https://www.ifixit.com/Parts"}]'::jsonb,
    '[
      {"stepid": 9001021, "orderby": 1, "title": "Remove shroud perimeter screws", "lines": [{"text_raw": "Remove the small Phillips screws securing the brushed aluminum fan shroud without separating the heatsink."}]},
      {"stepid": 9001022, "orderby": 2, "title": "Unplug dual PWM fan headers", "lines": [{"text_raw": "Gently wiggle the 4-pin PWM connectors straight out from the board edge."}]},
      {"stepid": 9001023, "orderby": 3, "title": "Install replacement Axial-Tech fans & test RPM", "lines": [{"text_raw": "Route fan wires cleanly into shroud channels and verify 0dB fan stop + full load curve."}]}
    ]'::jsonb,
    now() - interval '1 day',
    now() + interval '365 days'
  ),
  (
    900103,
    'Sony PlayStation 5',
    'PlayStation 5 Cooling Fan & Liquid Metal Inspection',
    'Sony Console',
    'Moderate',
    3600,
    'https://www.ifixit.com/Guide/How+to+Open+and+Clean+a+PlayStation+5/174398',
    '[
      {"text": "TR9 Torx Security Screwdriver", "url": "https://www.ifixit.com/Store/Tools/TR9-Torx-Security-Screwdriver/IF145-024"},
      {"text": "Spudger", "url": "https://www.ifixit.com/Store/Tools/Spudger/IF145-002"}
    ]'::jsonb,
    '[{"text": "PS5 23-Blade Internal Cooling Fan", "url": "https://www.ifixit.com/Parts"}]'::jsonb,
    '[
      {"stepid": 9001031, "orderby": 1, "title": "Slide off outer faceplates", "lines": [{"text_raw": "Lift the PlayStation logo corner slightly and slide the white cover downward."}]},
      {"stepid": 9001032, "orderby": 2, "title": "Unscrew fan grille & disconnect 3-pin lead", "lines": [{"text_raw": "Remove the 4 TR9 fan screws and lift the 3-pin connector vertically."}]},
      {"stepid": 9001033, "orderby": 3, "title": "Clear PSU ventilation channels", "lines": [{"text_raw": "Remove dust buildup from heatsink fins and power supply vents before reassembly."}]}
    ]'::jsonb,
    now() - interval '2 days',
    now() + interval '365 days'
  ),
  (
    900104,
    'iPhone 14',
    'iPhone 14 Battery Replacement',
    'Apple Phone',
    'Moderate',
    2400,
    'https://www.ifixit.com/Guide/iPhone+14+Battery+Replacement/152966',
    '[
      {"text": "P2 Pentalobe Screwdriver", "url": "https://www.ifixit.com/Store/Tools/P2-Pentalobe-Screwdriver-iPhone/IF145-096"},
      {"text": "Tri-point Y000 Screwdriver", "url": "https://www.ifixit.com/Store/Tools/Tri-point-Y000-Screwdriver/IF145-306"},
      {"text": "iOpener or Heat Gun", "url": "https://www.ifixit.com/Store/Tools/iOpener/IF145-198"},
      {"text": "Suction Handle", "url": "https://www.ifixit.com/Tools"}
    ]'::jsonb,
    '[{"text": "iPhone 14 Replacement Battery + Adhesive", "url": "https://www.ifixit.com/Parts"}]'::jsonb,
    '[
      {"stepid": 9001041, "orderby": 1, "title": "Discharge battery below 25% & remove pentalobe screws", "lines": [{"text_raw": "Power off completely and remove the two P2 screws flanking the Lightning port."}]},
      {"stepid": 9001042, "orderby": 2, "title": "Warm rear glass adhesive & open back glass", "lines": [{"text_raw": "Apply mild heat around perimeter adhesive and slice cleanly with an opening pick."}]},
      {"stepid": 9001043, "orderby": 3, "title": "Remove connector bracket & disconnect battery", "lines": [{"text_raw": "Remove Y000 screws on the lower shield and pry the battery flex up with a spudger."}]},
      {"stepid": 9001044, "orderby": 4, "title": "Pull adhesive tabs & seat new battery", "lines": [{"text_raw": "Pull stretch-release strips slowly at a low angle; install new adhesive and test charging."}]}
    ]'::jsonb,
    now() - interval '2 days',
    now() + interval '365 days'
  ),
  (
    900105,
    'Sony Alpha a7 III',
    'Sony Alpha a7 III Battery Door Replacement',
    'Sony Camera',
    'Easy',
    900,
    'https://www.ifixit.com/Guide/Sony+a7iii+Disassembly/166520',
    '[
      {"text": "Precision Tweezers", "url": "https://www.ifixit.com/Tools"},
      {"text": "DeoxIT Contact Cleaner", "url": "https://www.ifixit.com/Tools"}
    ]'::jsonb,
    '[{"text": "NP-FZ100 Battery Chamber Door Assembly", "url": "https://www.ifixit.com/Parts"}]'::jsonb,
    '[
      {"stepid": 9001051, "orderby": 1, "title": "Release quick-latch hinge pin", "lines": [{"text_raw": "Slide the small spring-loaded latch pin on the battery cover hinge to remove damaged door."}]},
      {"stepid": 9001052, "orderby": 2, "title": "Clean gold battery terminals & install door", "lines": [{"text_raw": "Swab oxidation off chamber pins with contact cleaner and snap replacement door pin into place."}]}
    ]'::jsonb,
    now() - interval '3 days',
    now() + interval '365 days'
  ),
  (
    900106,
    'Nintendo Switch OLED',
    'Nintendo Switch OLED Cooling Fan & Thermal Paste',
    'Nintendo Console',
    'Moderate',
    2400,
    'https://www.ifixit.com/Guide/Nintendo+Switch+OLED+Model+Screen+Replacement/150112',
    '[
      {"text": "Tri-point Y00 Screwdriver", "url": "https://www.ifixit.com/Store/Tools/Tri-point-Y00-Screwdriver/IF145-307"},
      {"text": "Phillips #000 Screwdriver", "url": "https://www.ifixit.com/Tools"}
    ]'::jsonb,
    '[{"text": "Switch OLED Internal Cooling Fan", "url": "https://www.ifixit.com/Parts"}]'::jsonb,
    '[
      {"stepid": 9001061, "orderby": 1, "title": "Remove rear Y00 cover screws", "lines": [{"text_raw": "Remove the four Y00 screws and microSD slot screw, then lift rear housing."}]},
      {"stepid": 9001062, "orderby": 2, "title": "Disconnect battery & remove heat pipe", "lines": [{"text_raw": "Disconnect battery flex first, then remove the 3 heatsink screws and replace fan."}]}
    ]'::jsonb,
    now() - interval '2 days',
    now() + interval '365 days'
  )
on conflict (guide_id) do update set
  title = excluded.title,
  difficulty = excluded.difficulty,
  guide_url = excluded.guide_url,
  tools = excluded.tools,
  parts = excluded.parts,
  steps = excluded.steps;

-- 4. Demo Listings (18 listings across all 6 categories & every status)
insert into public.listings (
  id, user_id, watchlist_id, source, external_id, source_url, category, title,
  raw_description, condition_label, buying_format, ask_price, inbound_shipping,
  bid_count, seller_username, seller_feedback_score, seller_feedback_pct,
  returns_accepted, image_urls, status, stage1_label, stage1_pass_prob, is_demo, ingested_at
) values
  -- 1: Worked Example 1 (ThinkPad T14 Gen 2, BUY)
  (
    '20000000-0000-4000-8000-000000000001'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    '10000000-0000-4000-8000-000000000001'::uuid,
    'ebay', 'demo-ebay-t14-001', 'https://www.ebay.com/sch/i.html?_nkw=Lenovo+ThinkPad+T14+Gen+2&LH_ItemCondition=7000',
    'laptop', 'Lenovo ThinkPad T14 Gen 2 i5-1145G7 16GB — Cracked Screen Boots BIOS',
    'Company off-lease ThinkPad T14 Gen 2. Screen has hairline crack on right side, external HDMI works fine and boots straight to BIOS with no supervisor lock. No charger included.',
    'For parts or not working', 'FIXED_PRICE', 68.00, 14.00, 0,
    'socal_it_surplus', 1420, 99.60, true, '{}',
    'buy_candidate', 'PASS_CANDIDATE', 0.9420, true, now() - interval '15 minutes'
  ),
  -- 2: Worked Example 2 (ROG Strix RTX 3080, BUY on Jawa)
  (
    '20000000-0000-4000-8000-000000000002'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    '10000000-0000-4000-8000-000000000002'::uuid,
    'ebay', 'demo-ebay-3080-002', 'https://www.ebay.com/sch/i.html?_nkw=ASUS+ROG+Strix+RTX+3080&LH_ItemCondition=7000',
    'pc_gpu', 'ASUS ROG Strix RTX 3080 10GB GDDR6X — Rattling / Dead Fans Clean POST',
    'Card displays video cleanly and passes Windows boot, but center and right cooling fans rattle and stall under load. Factory warranty seal intact.',
    'For parts or not working', 'BEST_OFFER', 110.00, 14.00, 0,
    'pc_builder_deals', 385, 99.20, false, '{}',
    'buy_candidate', 'PASS_CANDIDATE', 0.9180, true, now() - interval '25 minutes'
  ),
  -- 3: Phone (iPhone 14 Dead Battery, BUY)
  (
    '20000000-0000-4000-8000-000000000003'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    null,
    'fb_marketplace', 'demo-fb-ip14-003', 'https://unbrick.local/quick-paste',
    'phone_tablet', 'Apple iPhone 14 128GB Unlocked — Battery Swollen / 69% Health',
    'Clean OLED and Face ID works, FMI turned off and factory reset. Battery drains in 20 minutes. Local pickup Irvine.',
    'Local Pickup · Used/Broken', 'LOCAL_CLASSIFIEDS', 115.00, 0.00, 0,
    'irvine_local_seller', null, null, false, '{}',
    'buy_candidate', 'PASS_CANDIDATE', 0.9050, true, now() - interval '40 minutes'
  ),
  -- 4: Audio (Denon AVR-S760H, BUY)
  (
    '20000000-0000-4000-8000-000000000004'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    '10000000-0000-4000-8000-000000000004'::uuid,
    'gsa_auctions', 'demo-gsa-denon-004', 'https://gsaauctions.gov/auctions/home',
    'audio', 'Denon AVR-S760H 7.2Ch 8K Receiver — Blown Main Fuse / No Remote',
    'Unit went dark after power strip surge. No burning smell, fuse on power inlet board is visibly blown.',
    'For parts or not working', 'AUCTION', 65.00, 18.00, 2,
    'gsa_fed_surplus', 9900, 99.90, false, '{}',
    'buy_candidate', 'PASS_CANDIDATE', 0.8710, true, now() - interval '1 hour'
  ),
  -- 5: Console (Switch OLED Overheating Fan, BUY)
  (
    '20000000-0000-4000-8000-000000000005'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    '10000000-0000-4000-8000-000000000003'::uuid,
    'shopgoodwill', 'demo-sgw-swoled-005', 'https://shopgoodwill.com/categories/computers-electronics',
    'console', 'Nintendo Switch OLED Tablet Only — Loud Fan Overheats After 10m',
    'Boots to home screen, touchscreen and Joy-Con rails work. Internal fan buzzes loudly and shuts down from heat after 10 minutes.',
    'For parts or not working', 'AUCTION', 72.00, 11.00, 3,
    'goodwill_oc', 4100, 98.80, false, '{}',
    'buy_candidate', 'PASS_CANDIDATE', 0.8920, true, now() - interval '90 minutes'
  ),
  -- 6: Camera (Sony a7 III Corroded Battery Door, WATCHING)
  (
    '20000000-0000-4000-8000-000000000006'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    null,
    'ebay', 'demo-ebay-a7iii-006', 'https://www.ebay.com/sch/i.html?_nkw=Sony+Alpha+a7+III&LH_ItemCondition=7000',
    'camera', 'Sony Alpha a7 III Body — Corroded Battery Door Latch, Clean Sensor',
    'Battery door spring latch snapped and contacts show mild green oxidation. Sensor glass is spotless.',
    'For parts or not working', 'FIXED_PRICE', 190.00, 12.00, 0,
    'pacific_cam_outlet', 640, 99.40, true, '{}',
    'watching', 'PASS_CANDIDATE', 0.8840, true, now() - interval '2 hours'
  ),
  -- 7: Laptop (ThinkPad X1 Carbon Gen 9, NEEDS VERIFY — untested no charger)
  (
    '20000000-0000-4000-8000-000000000007'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    '10000000-0000-4000-8000-000000000001'::uuid,
    'ebay', 'demo-ebay-x1c9-007', 'https://www.ebay.com/sch/i.html?_nkw=ThinkPad+X1+Carbon+Gen+9&LH_ItemCondition=7000',
    'laptop', 'Lenovo ThinkPad X1 Carbon Gen 9 — Untested No USB-C Charger',
    'Estate cleanout find, clean 14 inch screen and intact chassis. Untested because we do not have a 65W USB-C charger.',
    'For parts or not working', 'FIXED_PRICE', 125.00, 14.00, 0,
    'estate_tech_finds', 210, 98.50, false, '{}',
    'needs_verify', 'PASS_CANDIDATE', 0.8490, true, now() - interval '3 hours'
  ),
  -- 8: Stage 2 Reject (MacBook Pro M1 Activation Lock)
  (
    '20000000-0000-4000-8000-000000000008'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    null,
    'ebay', 'demo-ebay-mbp-008', 'https://www.ebay.com/sch/i.html?_nkw=MacBook+Pro+13+M1&LH_ItemCondition=7000',
    'laptop', 'Apple MacBook Pro 13 M1 2020 — Activation Lock / MDM Enrolled',
    'Powers on cleanly to macOS setup assistant requesting company Remote Management login. Sold as parts.',
    'For parts or not working', 'FIXED_PRICE', 145.00, 12.00, 0,
    'metro_liquidators', 890, 99.10, false, '{}',
    'stage2_rejected', 'PASS_CANDIDATE', 0.6200, true, now() - interval '4 hours'
  ),
  -- 9: Stage 2 Reject (EVGA RTX 3070 Code 43)
  (
    '20000000-0000-4000-8000-000000000009'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    '10000000-0000-4000-8000-000000000002'::uuid,
    'ebay', 'demo-ebay-3070-009', 'https://www.ebay.com/sch/i.html?_nkw=EVGA+RTX+3070+FTW3&LH_ItemCondition=7000',
    'pc_gpu', 'EVGA RTX 3070 FTW3 Ultra — Error Code 43 Green Artifact Lines',
    'Shows green horizontal artifact blocks on BIOS POST and stops in Windows Device Manager with Error Code 43.',
    'For parts or not working', 'FIXED_PRICE', 120.00, 14.00, 0,
    'mining_rack_clearout', 155, 97.90, false, '{}',
    'stage2_rejected', 'PASS_CANDIDATE', 0.5510, true, now() - interval '5 hours'
  ),
  -- 10: Stage 1 Reject (Empty Box Only)
  (
    '20000000-0000-4000-8000-000000000010'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    '10000000-0000-4000-8000-000000000003'::uuid,
    'ebay', 'demo-ebay-box-010', 'https://www.ebay.com/sch/i.html?_nkw=PlayStation+5+Disc&LH_ItemCondition=7000',
    'console', 'Sony PlayStation 5 Disc Retail Empty Box Only + Foam Inserts',
    'Original retail cardboard box and cardboard inserts ONLY. No console or cables included.',
    'For parts or not working', 'FIXED_PRICE', 28.00, 12.00, 0,
    'cardboard_collector', 42, 100.00, false, '{}',
    'stage1_rejected', 'JUNK_ACCESSORY', 0.1140, true, now() - interval '6 hours'
  ),
  -- 11..18: 8 Purchased Listings backing the 8 Demo Repairs
  (
    '20000000-0000-4000-8000-000000000011'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    '10000000-0000-4000-8000-000000000001'::uuid,
    'ebay', 'demo-pur-t14-011', 'https://www.ebay.com/sch/i.html?_nkw=Lenovo+ThinkPad+T14+Gen+2&LH_ItemCondition=7000',
    'laptop', 'Lenovo ThinkPad T14 Gen 2 — Cracked FHD LCD (Bench Active)',
    'Cracked panel, boots to BIOS cleanly.', 'For parts or not working', 'FIXED_PRICE',
    68.00, 14.00, 0, 'corp_refresh_ca', 820, 99.70, true, '{}',
    'purchased', 'PASS_CANDIDATE', 0.9480, true, now() - interval '3 days'
  ),
  (
    '20000000-0000-4000-8000-000000000012'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    null,
    'offerup', 'demo-pur-ip14-012', 'https://unbrick.local/quick-paste',
    'phone_tablet', 'Apple iPhone 14 128GB — Weak Battery (Awaiting Parts)',
    'Clean screen, battery 67% health, FMI off.', 'Local Pickup', 'LOCAL_CLASSIFIEDS',
    120.00, 0.00, 0, 'oc_wireless', null, null, false, '{}',
    'purchased', 'PASS_CANDIDATE', 0.9120, true, now() - interval '4 days'
  ),
  (
    '20000000-0000-4000-8000-000000000013'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    '10000000-0000-4000-8000-000000000001'::uuid,
    'ebay', 'demo-pur-t14-013', 'https://www.ebay.com/sch/i.html?_nkw=Lenovo+ThinkPad+T14+Gen+2&LH_ItemCondition=7000',
    'laptop', 'Lenovo ThinkPad T14 Gen 2 — Missing SSD + Dead Fan (Closed Win)',
    'No NVMe drive and noisy fan.', 'For parts or not working', 'FIXED_PRICE',
    74.00, 14.00, 0, 'bayarea_it', 1100, 99.50, true, '{}',
    'purchased', 'PASS_CANDIDATE', 0.9310, true, now() - interval '14 days'
  ),
  (
    '20000000-0000-4000-8000-000000000014'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    '10000000-0000-4000-8000-000000000002'::uuid,
    'ebay', 'demo-pur-3080-014', 'https://www.ebay.com/sch/i.html?_nkw=ASUS+ROG+Strix+RTX+3080&LH_ItemCondition=7000',
    'pc_gpu', 'ASUS ROG Strix RTX 3080 10GB — Dead Cooling Fans (Closed Jawa Win)',
    'Clean POST, 2 fans dead.', 'For parts or not working', 'BEST_OFFER',
    112.00, 14.00, 0, 'gamer_rig_parts', 290, 99.10, false, '{}',
    'purchased', 'PASS_CANDIDATE', 0.9040, true, now() - interval '18 days'
  ),
  (
    '20000000-0000-4000-8000-000000000015'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    null,
    'fb_marketplace', 'demo-pur-ip14-015', 'https://unbrick.local/quick-paste',
    'phone_tablet', 'Apple iPhone 14 128GB Unlocked — Cracked Back Glass + Battery (Closed Swappa Win)',
    'OLED intact, Face ID works, back glass cracked.', 'Local Pickup', 'LOCAL_CLASSIFIEDS',
    125.00, 0.00, 0, 'anaheim_seller', null, null, false, '{}',
    'purchased', 'PASS_CANDIDATE', 0.8890, true, now() - interval '22 days'
  ),
  (
    '20000000-0000-4000-8000-000000000016'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    '10000000-0000-4000-8000-000000000003'::uuid,
    'shopgoodwill', 'demo-pur-ps5-016', 'https://shopgoodwill.com/categories/computers-electronics',
    'console', 'Sony PS5 Disc — Thermal Shutdown / Blocked Fan (Closed Local Win)',
    'Powers on, shuts down after 15 mins in game.', 'For parts or not working', 'AUCTION',
    130.00, 16.00, 4, 'goodwill_sd', 5300, 99.00, false, '{}',
    'purchased', 'PASS_CANDIDATE', 0.8620, true, now() - interval '25 days'
  ),
  (
    '20000000-0000-4000-8000-000000000017'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    '10000000-0000-4000-8000-000000000004'::uuid,
    'gsa_auctions', 'demo-pur-denon-017', 'https://gsaauctions.gov/auctions/home',
    'audio', 'Denon AVR-S760H 7.2 Receiver — Blown Fuse (Closed eBay Win)',
    'Blown inlet fuse.', 'For parts or not working', 'AUCTION',
    58.00, 18.00, 1, 'gsa_fed_surplus', 9900, 99.90, false, '{}',
    'purchased', 'PASS_CANDIDATE', 0.8750, true, now() - interval '29 days'
  ),
  (
    '20000000-0000-4000-8000-000000000018'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    '10000000-0000-4000-8000-000000000001'::uuid,
    'ebay', 'demo-pur-x1c9-018', 'https://www.ebay.com/sch/i.html?_nkw=ThinkPad+X1+Carbon+Gen+9&LH_ItemCondition=7000',
    'laptop', 'Lenovo ThinkPad X1 Carbon Gen 9 — Hidden Board Liquid Short (Parted Out)',
    'Listed as battery issue; arrived with concealed board corrosion around USB-C PD IC.', 'For parts or not working', 'FIXED_PRICE',
    115.00, 14.00, 0, 'untested_lot_llc', 94, 96.40, false, '{}',
    'purchased', 'PASS_CANDIDATE', 0.7800, true, now() - interval '33 days'
  )
on conflict (id) do update set
  source_url = excluded.source_url;

-- 5. Demo Diagnoses
insert into public.diagnoses (
  listing_id, user_id, schema_version, llm_model_id, normalized_model, normalized_sku_key,
  predicted_fault_code, fault_summary, repair_tier, hard_disqualifiers, visual_red_flags,
  has_power_cord, powers_on_evidence, est_parts_needed, est_parts_cost_total,
  est_repair_hours, seller_questions, ifixit_guide_id, llm_confidence, raw_json, is_demo
) values
  (
    '20000000-0000-4000-8000-000000000001'::uuid, '00000000-0000-0000-0000-000000000001'::uuid,
    'v1.0', 'gemini-3.5-flash-lite', 'Lenovo ThinkPad T14 Gen 2', 'laptop::lenovo_thinkpad_t14_gen2_i5',
    'cracked_screen', 'Cracked 14" FHD IPS LCD panel; boots cleanly to BIOS via HDMI with no supervisor password.',
    'tier_1_modular', '{}',
    '{"missing_screws": false, "pry_marks": false, "liquid_damage": false, "crushed_frame": false, "prior_repair_attempt": false}'::jsonb,
    false, true, '[{"part_name": "14\" FHD IPS eDP LCD Panel", "est_cost_usd": 42}]'::jsonb,
    42.00, 1.25,
    array['Can you verify Computrace is disabled in BIOS Security?'],
    900101, 0.945, '{"schema_version":"v1.0","demo":true}'::jsonb, true
  ),
  (
    '20000000-0000-4000-8000-000000000002'::uuid, '00000000-0000-0000-0000-000000000001'::uuid,
    'v1.0', 'gemini-3.5-flash-lite', 'ASUS ROG Strix RTX 3080 10GB', 'pc_gpu::asus_rog_strix_rtx_3080_10gb',
    'cooling_fan_thermal', 'Rattling / dead Axial-Tech shroud fans; card outputs clean display and passes Windows boot.',
    'tier_1_modular', '{}',
    '{"missing_screws": false, "pry_marks": false, "liquid_damage": false, "crushed_frame": false, "prior_repair_attempt": false}'::jsonb,
    null, true, '[{"part_name": "Triple Axial-Tech Fan Kit + Paste", "est_cost_usd": 35}]'::jsonb,
    35.00, 1.50,
    array['Has the card passed a short 3D stress test on external airflow?'],
    900102, 0.920, '{"schema_version":"v1.0","demo":true}'::jsonb, true
  ),
  (
    '20000000-0000-4000-8000-000000000003'::uuid, '00000000-0000-0000-0000-000000000001'::uuid,
    'v1.0', 'gemini-3.5-flash-lite', 'Apple iPhone 14 128GB Unlocked', 'phone_tablet::apple_iphone_14_128gb_unlocked',
    'dead_battery', 'Degraded/swollen lithium battery (69% health); clean OLED and Find My disabled.',
    'tier_1_modular', '{}',
    '{"missing_screws": false, "pry_marks": false, "liquid_damage": false, "crushed_frame": false, "prior_repair_attempt": false}'::jsonb,
    false, true, '[{"part_name": "iPhone 14 Battery + Adhesive Kit", "est_cost_usd": 28}]'::jsonb,
    28.00, 1.00, '{}',
    900104, 0.910, '{"schema_version":"v1.0","demo":true}'::jsonb, true
  ),
  (
    '20000000-0000-4000-8000-000000000004'::uuid, '00000000-0000-0000-0000-000000000001'::uuid,
    'v1.0', 'gemini-3.5-flash-lite', 'Denon AVR-S760H 7.2 Receiver', 'audio::denon_avr_s760h',
    'charging_port_modular', 'Blown AC mains ceramic fuse on modular inlet board; zero board charring noted.',
    'tier_1_modular', '{}',
    '{"missing_screws": false, "pry_marks": false, "liquid_damage": false, "crushed_frame": false, "prior_repair_attempt": false}'::jsonb,
    true, false, '[{"part_name": "Ceramic Slow-Blow Fuse Pack", "est_cost_usd": 8}]'::jsonb,
    8.00, 0.75, '{}',
    null, 0.875, '{"schema_version":"v1.0","demo":true}'::jsonb, true
  ),
  (
    '20000000-0000-4000-8000-000000000005'::uuid, '00000000-0000-0000-0000-000000000001'::uuid,
    'v1.0', 'gemini-3.5-flash-lite', 'Nintendo Switch OLED', 'console::nintendo_switch_oled',
    'cooling_fan_thermal', 'Stalled cooling fan causing thermal shutdown after 10 minutes of play.',
    'tier_1_modular', '{}',
    '{"missing_screws": false, "pry_marks": false, "liquid_damage": false, "crushed_frame": false, "prior_repair_attempt": false}'::jsonb,
    false, true, '[{"part_name": "Switch OLED Cooling Fan + Paste", "est_cost_usd": 18}]'::jsonb,
    18.00, 1.00, '{}',
    900106, 0.900, '{"schema_version":"v1.0","demo":true}'::jsonb, true
  ),
  (
    '20000000-0000-4000-8000-000000000006'::uuid, '00000000-0000-0000-0000-000000000001'::uuid,
    'v1.0', 'gemini-3.5-flash-lite', 'Sony Alpha a7 III Body', 'camera::sony_alpha_a7_iii_body',
    'cosmetic_hinge_bezel', 'Broken battery door latch pin with minor gold terminal oxidation; clean sensor.',
    'tier_1_modular', '{}',
    '{"missing_screws": false, "pry_marks": false, "liquid_damage": false, "crushed_frame": false, "prior_repair_attempt": false}'::jsonb,
    false, null, '[{"part_name": "NP-FZ100 Battery Door Assembly", "est_cost_usd": 24}]'::jsonb,
    24.00, 0.75,
    array['Does the camera power on when holding the battery cover shut manually?'],
    900105, 0.880, '{"schema_version":"v1.0","demo":true}'::jsonb, true
  ),
  (
    '20000000-0000-4000-8000-000000000007'::uuid, '00000000-0000-0000-0000-000000000001'::uuid,
    'v1.0', 'gemini-3.5-flash-lite', 'Lenovo ThinkPad X1 Carbon Gen 9', 'laptop::lenovo_thinkpad_x1_carbon_gen9',
    'untested_no_charger', 'Untested estate cleanout lacking 65W USB-C charger; intact screen and clean palmrest.',
    'tier_1_modular', '{}',
    '{"missing_screws": false, "pry_marks": false, "liquid_damage": false, "crushed_frame": false, "prior_repair_attempt": false}'::jsonb,
    false, null, '[{"part_name": "65W USB-C Charger + Thermal Paste", "est_cost_usd": 25}]'::jsonb,
    25.00, 1.00,
    array[
      'Does a USB-C phone charger trigger an amber LED next to the Thunderbolt port?',
      'Are all bottom Torx/Phillips screws still present?'
    ],
    null, 0.790, '{"schema_version":"v1.0","demo":true}'::jsonb, true
  ),
  (
    '20000000-0000-4000-8000-000000000008'::uuid, '00000000-0000-0000-0000-000000000001'::uuid,
    'v1.0', 'gemini-3.5-flash-lite', 'Apple MacBook Pro 13 M1 2020', 'laptop::apple_macbook_pro_13_m1',
    'activation_bios_lock', 'Enrolled in corporate MDM / Activation Lock; non-removable Apple Silicon lock.',
    'unfixable', array['mdm_enrolled', 'icloud_activation_lock'],
    '{"missing_screws": false, "pry_marks": false, "liquid_damage": false, "crushed_frame": false, "prior_repair_attempt": false}'::jsonb,
    false, true, '[]'::jsonb, 0.00, 1.00, '{}',
    null, 0.970, '{"schema_version":"v1.0","demo":true}'::jsonb, true
  ),
  (
    '20000000-0000-4000-8000-000000000009'::uuid, '00000000-0000-0000-0000-000000000001'::uuid,
    'v1.0', 'gemini-3.5-flash-lite', 'EVGA RTX 3070 FTW3 Ultra', 'pc_gpu::evga_rtx_3070_ftw3_8gb',
    'gpu_artifact_code43', 'Green artifacts on POST with Error Code 43 indicating VRAM/BGA core fault.',
    'tier_2_board_level', array['vram_bga_fault'],
    '{"missing_screws": false, "pry_marks": false, "liquid_damage": false, "crushed_frame": true, "prior_repair_attempt": false}'::jsonb,
    null, true, '[]'::jsonb, 0.00, 3.50, '{}',
    null, 0.955, '{"schema_version":"v1.0","demo":true}'::jsonb, true
  ),
  (
    '20000000-0000-4000-8000-000000000011'::uuid, '00000000-0000-0000-0000-000000000001'::uuid,
    'v1.0', 'gemini-3.5-flash-lite', 'Lenovo ThinkPad T14 Gen 2', 'laptop::lenovo_thinkpad_t14_gen2_i5',
    'cracked_screen', 'Cracked 14" FHD LCD panel; boots cleanly to BIOS.',
    'tier_1_modular', '{}', '{"missing_screws": false, "pry_marks": false, "liquid_damage": false, "crushed_frame": false, "prior_repair_attempt": false}'::jsonb,
    false, true, '[{"part_name": "14\" FHD IPS eDP LCD Panel", "est_cost_usd": 42}]'::jsonb,
    42.00, 1.25, '{}', 900101, 0.945, '{"schema_version":"v1.0","demo":true}'::jsonb, true
  ),
  (
    '20000000-0000-4000-8000-000000000012'::uuid, '00000000-0000-0000-0000-000000000001'::uuid,
    'v1.0', 'gemini-3.5-flash-lite', 'Apple iPhone 14 128GB Unlocked', 'phone_tablet::apple_iphone_14_128gb_unlocked',
    'dead_battery', 'Weak battery at 67% capacity.',
    'tier_1_modular', '{}', '{"missing_screws": false, "pry_marks": false, "liquid_damage": false, "crushed_frame": false, "prior_repair_attempt": false}'::jsonb,
    false, true, '[{"part_name": "iPhone 14 Replacement Battery", "est_cost_usd": 28}]'::jsonb,
    28.00, 1.00, '{}', 900104, 0.915, '{"schema_version":"v1.0","demo":true}'::jsonb, true
  ),
  (
    '20000000-0000-4000-8000-000000000013'::uuid, '00000000-0000-0000-0000-000000000001'::uuid,
    'v1.0', 'gemini-3.5-flash-lite', 'Lenovo ThinkPad T14 Gen 2', 'laptop::lenovo_thinkpad_t14_gen2_i5',
    'missing_storage_ram', 'Missing NVMe SSD and noisy cooling fan.',
    'tier_1_modular', '{}', '{"missing_screws": false, "pry_marks": false, "liquid_damage": false, "crushed_frame": false, "prior_repair_attempt": false}'::jsonb,
    false, true, '[{"part_name": "256GB NVMe SSD + Fan", "est_cost_usd": 36}]'::jsonb,
    36.00, 1.00, '{}', 900101, 0.930, '{"schema_version":"v1.0","demo":true}'::jsonb, true
  ),
  (
    '20000000-0000-4000-8000-000000000014'::uuid, '00000000-0000-0000-0000-000000000001'::uuid,
    'v1.0', 'gemini-3.5-flash-lite', 'ASUS ROG Strix RTX 3080 10GB', 'pc_gpu::asus_rog_strix_rtx_3080_10gb',
    'cooling_fan_thermal', 'Two dead shroud fans; clean POST.',
    'tier_1_modular', '{}', '{"missing_screws": false, "pry_marks": false, "liquid_damage": false, "crushed_frame": false, "prior_repair_attempt": false}'::jsonb,
    null, true, '[{"part_name": "Axial-Tech Fan Kit", "est_cost_usd": 35}]'::jsonb,
    35.00, 1.50, '{}', 900102, 0.920, '{"schema_version":"v1.0","demo":true}'::jsonb, true
  ),
  (
    '20000000-0000-4000-8000-000000000015'::uuid, '00000000-0000-0000-0000-000000000001'::uuid,
    'v1.0', 'gemini-3.5-flash-lite', 'Apple iPhone 14 128GB Unlocked', 'phone_tablet::apple_iphone_14_128gb_unlocked',
    'cosmetic_hinge_bezel', 'Cracked rear glass & worn battery.',
    'tier_1_modular', '{}', '{"missing_screws": false, "pry_marks": false, "liquid_damage": false, "crushed_frame": false, "prior_repair_attempt": false}'::jsonb,
    false, true, '[{"part_name": "Rear Glass + Battery", "est_cost_usd": 45}]'::jsonb,
    45.00, 1.50, '{}', 900104, 0.895, '{"schema_version":"v1.0","demo":true}'::jsonb, true
  ),
  (
    '20000000-0000-4000-8000-000000000016'::uuid, '00000000-0000-0000-0000-000000000001'::uuid,
    'v1.0', 'gemini-3.5-flash-lite', 'Sony PlayStation 5 Disc', 'console::sony_playstation_5_disc',
    'cooling_fan_thermal', 'Blocked cooling vents & seized fan.',
    'tier_1_modular', '{}', '{"missing_screws": false, "pry_marks": false, "liquid_damage": false, "crushed_frame": false, "prior_repair_attempt": false}'::jsonb,
    true, true, '[{"part_name": "PS5 23-Blade Fan", "est_cost_usd": 29}]'::jsonb,
    29.00, 1.25, '{}', 900103, 0.880, '{"schema_version":"v1.0","demo":true}'::jsonb, true
  ),
  (
    '20000000-0000-4000-8000-000000000017'::uuid, '00000000-0000-0000-0000-000000000001'::uuid,
    'v1.0', 'gemini-3.5-flash-lite', 'Denon AVR-S760H 7.2 Receiver', 'audio::denon_avr_s760h',
    'charging_port_modular', 'Blown ceramic mains fuse.',
    'tier_1_modular', '{}', '{"missing_screws": false, "pry_marks": false, "liquid_damage": false, "crushed_frame": false, "prior_repair_attempt": false}'::jsonb,
    true, false, '[{"part_name": "Mains Fuse", "est_cost_usd": 8}]'::jsonb,
    8.00, 0.75, '{}', null, 0.880, '{"schema_version":"v1.0","demo":true}'::jsonb, true
  ),
  (
    '20000000-0000-4000-8000-000000000018'::uuid, '00000000-0000-0000-0000-000000000001'::uuid,
    'v1.0', 'gemini-3.5-flash-lite', 'Lenovo ThinkPad X1 Carbon Gen 9', 'laptop::lenovo_thinkpad_x1_carbon_gen9',
    'dead_battery', 'Listed as battery fault; later revealed board PD IC corrosion.',
    'tier_1_modular', '{}', '{"missing_screws": false, "pry_marks": true, "liquid_damage": false, "crushed_frame": false, "prior_repair_attempt": false}'::jsonb,
    false, null, '[{"part_name": "Internal Battery", "est_cost_usd": 45}]'::jsonb,
    45.00, 1.50, '{}', null, 0.760, '{"schema_version":"v1.0","demo":true}'::jsonb, true
  )
on conflict (listing_id) do nothing;

-- 6. Demo Valuations (exact worked examples for 0001 & 0002 + rich feed coverage)
insert into public.valuations (
  listing_id, user_id, comp_sku_key, working_median_price, predicted_exit_price,
  predicted_exit_p20, predicted_exit_p80, p_fix_calibrated, target_channel,
  est_channel_fee, est_outbound_shipping, net_payout_working, salvage_gross_est,
  salvage_net_floor, total_acquisition_cost, total_fix_cost, cost_to_median_ratio,
  profit_if_fixed, profit_if_failed, expected_profit_ev, max_safe_bid,
  binding_constraint, effective_hourly_ev, passes_all_guardrails, failed_guardrails, is_demo
) values
  -- Worked Example 1: ThinkPad T14 Gen 2
  (
    '20000000-0000-4000-8000-000000000001'::uuid, '00000000-0000-0000-0000-000000000001'::uuid,
    'laptop::lenovo_thinkpad_t14_gen2_i5', 320.00, 305.00, 278.00, 338.00, 0.8400,
    'ebay', 44.99, 14.00, 246.01, 120.31, 89.92,
    82.00, 124.00, 0.3875, 122.01, -34.08, 97.04, 72.00, 'cost_ratio', 77.63, true, '{}', true
  ),
  -- Worked Example 2: ROG Strix RTX 3080 (Jawa)
  (
    '20000000-0000-4000-8000-000000000002'::uuid, '00000000-0000-0000-0000-000000000001'::uuid,
    'pc_gpu::asus_rog_strix_rtx_3080_10gb', 410.00, 395.00, 368.00, 429.00, 0.7600,
    'jawa', 47.40, 15.00, 332.60, 165.64, 130.62,
    124.00, 159.00, 0.3878, 173.60, -28.38, 125.12, 115.00, 'cost_ratio', 83.42, true, '{}', true
  ),
  -- 3: iPhone 14 (local_cash)
  (
    '20000000-0000-4000-8000-000000000003'::uuid, '00000000-0000-0000-0000-000000000001'::uuid,
    'phone_tablet::apple_iphone_14_128gb_unlocked', 420.00, 399.00, 370.00, 430.00, 0.8500,
    'local_cash', 0.00, 0.00, 399.00, 150.00, 121.27,
    115.00, 143.00, 0.3405, 256.00, -21.73, 214.34, 140.00, 'cost_ratio', 214.34, true, '{}', true
  ),
  -- 4: Denon AVR-S760H
  (
    '20000000-0000-4000-8000-000000000004'::uuid, '00000000-0000-0000-0000-000000000001'::uuid,
    'audio::denon_avr_s760h', 295.00, 280.00, 252.00, 309.00, 0.8100,
    'ebay', 41.34, 14.00, 224.66, 110.00, 83.12,
    83.00, 91.00, 0.3085, 133.66, -7.88, 106.77, 65.12, 'salvage_floor', 142.36, true, '{}', true
  ),
  -- 5: Switch OLED
  (
    '20000000-0000-4000-8000-000000000005'::uuid, '00000000-0000-0000-0000-000000000001'::uuid,
    'console::nintendo_switch_oled', 235.00, 223.25, 204.00, 242.00, 0.8300,
    'ebay', 33.04, 15.00, 175.21, 92.00, 74.00,
    83.00, 101.00, 0.4298, 74.21, -27.00, 57.00, 65.00, 'cost_ratio', 57.00, false, array['max_total_cost_ratio', 'salvage_floor'], true
  ),
  -- 6: Sony a7 III (watching)
  (
    '20000000-0000-4000-8000-000000000006'::uuid, '00000000-0000-0000-0000-000000000001'::uuid,
    'camera::sony_alpha_a7_iii_body', 980.00, 931.00, 864.00, 1007.00, 0.7800,
    'ebay', 136.51, 14.00, 780.49, 340.00, 279.49,
    202.00, 226.00, 0.2306, 554.49, 53.49, 444.27, 188.00, 'budget', 592.36, false, array['max_buy_in_budget'], true
  ),
  -- 7: ThinkPad X1 Carbon Gen 9 (needs_verify)
  (
    '20000000-0000-4000-8000-000000000007'::uuid, '00000000-0000-0000-0000-000000000001'::uuid,
    'laptop::lenovo_thinkpad_x1_carbon_gen9', 450.00, 427.50, 389.00, 470.00, 0.7200,
    'ebay', 62.89, 15.00, 349.61, 160.00, 123.81,
    139.00, 164.00, 0.3644, 185.61, -40.19, 122.39, 109.81, 'salvage_floor', 122.39, false, array['salvage_floor'], true
  ),
  -- 11..18: Valuations for the 8 purchased items
  (
    '20000000-0000-4000-8000-000000000011'::uuid, '00000000-0000-0000-0000-000000000001'::uuid,
    'laptop::lenovo_thinkpad_t14_gen2_i5', 320.00, 305.00, 278.00, 338.00, 0.8400,
    'ebay', 44.99, 14.00, 246.01, 120.31, 89.92,
    82.00, 124.00, 0.3875, 122.01, -34.08, 97.04, 72.00, 'cost_ratio', 77.63, true, '{}', true
  ),
  (
    '20000000-0000-4000-8000-000000000012'::uuid, '00000000-0000-0000-0000-000000000001'::uuid,
    'phone_tablet::apple_iphone_14_128gb_unlocked', 420.00, 399.00, 370.00, 430.00, 0.8500,
    'swappa', 28.01, 8.00, 362.99, 150.00, 121.27,
    120.00, 148.00, 0.3524, 214.99, -26.73, 178.73, 140.00, 'cost_ratio', 178.73, true, '{}', true
  ),
  (
    '20000000-0000-4000-8000-000000000013'::uuid, '00000000-0000-0000-0000-000000000001'::uuid,
    'laptop::lenovo_thinkpad_t14_gen2_i5', 320.00, 308.00, 280.00, 340.00, 0.8600,
    'ebay', 45.43, 15.00, 247.57, 120.31, 89.92,
    88.00, 124.00, 0.3875, 123.57, -34.08, 101.50, 78.00, 'cost_ratio', 101.50, true, '{}', true
  ),
  (
    '20000000-0000-4000-8000-000000000014'::uuid, '00000000-0000-0000-0000-000000000001'::uuid,
    'pc_gpu::asus_rog_strix_rtx_3080_10gb', 410.00, 395.00, 368.00, 429.00, 0.7800,
    'jawa', 47.40, 14.00, 333.60, 165.64, 130.62,
    126.00, 161.00, 0.3927, 172.60, -30.38, 127.94, 115.00, 'cost_ratio', 85.29, true, '{}', true
  ),
  (
    '20000000-0000-4000-8000-000000000015'::uuid, '00000000-0000-0000-0000-000000000001'::uuid,
    'phone_tablet::apple_iphone_14_128gb_unlocked', 420.00, 405.00, 375.00, 438.00, 0.8100,
    'swappa', 28.41, 8.00, 368.59, 150.00, 121.27,
    125.00, 170.00, 0.4048, 198.59, -48.73, 151.60, 123.00, 'cost_ratio', 101.07, false, array['max_total_cost_ratio'], true
  ),
  (
    '20000000-0000-4000-8000-000000000016'::uuid, '00000000-0000-0000-0000-000000000001'::uuid,
    'console::sony_playstation_5_disc', 365.00, 350.00, 322.00, 378.00, 0.7900,
    'local_cash', 0.00, 0.00, 350.00, 145.00, 111.00,
    146.00, 175.00, 0.4795, 175.00, -64.00, 124.81, 101.00, 'cost_ratio', 99.85, false, array['max_total_cost_ratio', 'salvage_floor'], true
  ),
  (
    '20000000-0000-4000-8000-000000000017'::uuid, '00000000-0000-0000-0000-000000000001'::uuid,
    'audio::denon_avr_s760h', 295.00, 282.00, 255.00, 310.00, 0.8300,
    'ebay', 41.63, 14.00, 226.37, 110.00, 83.12,
    76.00, 84.00, 0.2847, 142.37, -0.88, 118.02, 65.12, 'salvage_floor', 157.36, true, '{}', true
  ),
  (
    '20000000-0000-4000-8000-000000000018'::uuid, '00000000-0000-0000-0000-000000000001'::uuid,
    'laptop::lenovo_thinkpad_x1_carbon_gen9', 450.00, 430.00, 395.00, 468.00, 0.7100,
    'ebay', 63.26, 15.00, 351.74, 160.00, 123.81,
    129.00, 174.00, 0.3867, 177.74, -50.19, 111.54, 109.81, 'salvage_floor', 74.36, false, array['salvage_floor'], true
  )
on conflict (listing_id) do nothing;

-- 7. Demo Repairs (2 active + 6 closed with realized P&L across channels)
insert into public.repairs (
  id, listing_id, user_id, ifixit_guide_id, status, completed_step_ids,
  bench_photos, copilot_chat_history,
  actual_buy_cost, actual_inbound_shipping, actual_parts_cost, actual_repair_hours,
  repair_succeeded, actual_exit_channel, actual_gross_sale, actual_platform_fees,
  actual_outbound_shipping, generated_resale_copy, notes, is_demo, purchased_at, closed_at
) values
  -- Active 1: ThinkPad T14 Gen 2 (in_progress with completed steps & copilot history)
  (
    '30000000-0000-4000-8000-000000000001'::uuid,
    '20000000-0000-4000-8000-000000000011'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    900101,
    'in_progress',
    array[9001011, 9001012, 9001013],
    '[]'::jsonb,
    '[
      {
        "id": "demo-usr-1",
        "role": "user",
        "text": "Internal battery is disconnected; bezel adhesive feels tight around the lower camera hinge. Should I pry from the inside or outside edge?",
        "photoPath": null,
        "createdAt": "2026-12-13T18:10:00Z"
      },
      {
        "id": "demo-ast-1",
        "role": "assistant",
        "llmModelId": "gemini-3.8-flash",
        "structured": {
          "referenced_step_number": 4,
          "visual_observation": "Battery is safely isolated; bottom bezel tape around the hinge clutch typically binds hardest.",
          "next_action_steps": [
            "Slide the iFixit opening pick from the outer top corners downward before gently warming the bottom chin adhesive.",
            "Pull the stretch-release tabs behind the LCD straight vertically once the bezel clips disengage."
          ],
          "safety_warnings": [
            "Keep the pick shallow near the bottom edge so you do not nick the 30-pin eDP display ribbon.",
            "Confirm BIOS battery disable and unplugged internal lead before touching the eDP latch."
          ],
          "escalate_to_part_out": false,
          "uncertainty_note": null
        },
        "createdAt": "2026-12-13T18:10:04Z"
      }
    ]'::jsonb,
    68.00, 14.00, 42.00, null, null, null, null, null, null,
    null,
    'Replacement FHD IPS panel arrived; steps 1-3 completed cleanly.',
    true, now() - interval '2 days', null
  ),
  -- Active 2: iPhone 14 (awaiting_parts with resale copy preview)
  (
    '30000000-0000-4000-8000-000000000002'::uuid,
    '20000000-0000-4000-8000-000000000012'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    900104,
    'awaiting_parts',
    array[9001041],
    '[]'::jsonb,
    '[]'::jsonb,
    120.00, 0.00, 28.00, null, null, 'swappa', null, null, null,
    '{
      "target_channel": "swappa",
      "listing_title": "Apple iPhone 14 128GB Unlocked — Fresh Battery, Clean OLED",
      "condition_summary": "Mint screen, freshly installed battery & waterproof seal",
      "body_markdown": "Professionally serviced Apple iPhone 14 128GB (Carrier Unlocked). Replaced degraded original cell with fresh replacement battery and new perimeter adhesive.",
      "testing_checklist": ["Face ID Verified", "True Tone Active", "100% Battery Charge Test", "Clean IMEI / FMI Off"],
      "disclosure_bullets": ["Battery replaced; iOS Settings may display Important Battery Message."],
      "suggested_list_price_usd": 395.00
    }'::jsonb,
    'Waiting on replacement adhesive kit delivery.',
    true, now() - interval '3 days', null
  ),
  -- Closed 1: ThinkPad T14 Gen 2 (fixed_sold on ebay -> +132.50 net)
  (
    '30000000-0000-4000-8000-000000000003'::uuid,
    '20000000-0000-4000-8000-000000000013'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    900101,
    'fixed_sold',
    array[9001011, 9001012, 9001013],
    '[]'::jsonb, '[]'::jsonb,
    74.00, 14.00, 36.00, 1.00, true, 'ebay', 315.00, 44.50, 14.00,
    '{
      "target_channel": "ebay",
      "listing_title": "Lenovo ThinkPad T14 Gen 2 i5 16GB 256GB NVMe Refurbished",
      "condition_summary": "Refurbished & stress-tested working",
      "body_markdown": "Installed brand new 256GB NVMe SSD and replacement cooling fan. Fresh thermal paste, clean Ubuntu/Windows BIOS check.",
      "testing_checklist": ["BIOS Unlocked", "NVMe SMART 100%", "Thermal Fan Curve OK"],
      "disclosure_bullets": ["No charger included unless requested."],
      "suggested_list_price_usd": 315.00
    }'::jsonb,
    'Installed 256GB NVMe and new fan; sold in 4 days.',
    true, now() - interval '14 days', now() - interval '10 days'
  ),
  -- Closed 2: ROG Strix RTX 3080 (fixed_sold on jawa -> +186.60 net)
  (
    '30000000-0000-4000-8000-000000000004'::uuid,
    '20000000-0000-4000-8000-000000000014'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    900102,
    'fixed_sold',
    array[9001021, 9001022, 9001023],
    '[]'::jsonb, '[]'::jsonb,
    112.00, 14.00, 35.00, 1.50, true, 'jawa', 410.00, 49.20, 13.20,
    '{
      "target_channel": "jawa",
      "listing_title": "ASUS ROG Strix RTX 3080 10GB — Fresh Axial-Tech Fans + Paste",
      "condition_summary": "Tested FurMark 30min max 68C",
      "body_markdown": "Replaced all 3 shroud fans with genuine-spec Axial-Tech replacements and cleaned heatsink.",
      "testing_checklist": ["3DMark TimeSpy Passed", "All 3 DP + 2 HDMI Outputs OK", "Zero Fan Rattle"],
      "disclosure_bullets": ["Shroud fans replaced; GPU core untouched."],
      "suggested_list_price_usd": 410.00
    }'::jsonb,
    'Zero coil whine, 68C peak load after fan swap.',
    true, now() - interval '18 days', now() - interval '13 days'
  ),
  -- Closed 3: iPhone 14 (fixed_sold on swappa -> +187.50 net)
  (
    '30000000-0000-4000-8000-000000000005'::uuid,
    '20000000-0000-4000-8000-000000000015'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    900104,
    'fixed_sold',
    array[9001041, 9001042, 9001043, 9001044],
    '[]'::jsonb, '[]'::jsonb,
    125.00, 0.00, 45.00, 1.50, true, 'swappa', 395.00, 29.50, 8.00,
    null,
    'Replaced rear housing glass & battery cleanly.',
    true, now() - interval '22 days', now() - interval '17 days'
  ),
  -- Closed 4: PS5 Disc (fixed_sold on local_cash -> +165.00 net)
  (
    '30000000-0000-4000-8000-000000000006'::uuid,
    '00000000-0000-4000-8000-000000000016'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    900103,
    'fixed_sold',
    array[9001031, 9001032, 9001033],
    '[]'::jsonb, '[]'::jsonb,
    130.00, 16.00, 29.00, 1.25, true, 'local_cash', 340.00, 0.00, 0.00,
    null,
    'Cleared heavy dust mat on PSU vents and replaced noisy fan; tested 2h Astros Playroom.',
    true, now() - interval '25 days', now() - interval '20 days'
  ),
  -- Closed 5: Denon AVR-S760H (fixed_sold on ebay -> +146.50 net)
  (
    '30000000-0000-4000-8000-000000000007'::uuid,
    '00000000-0000-4000-8000-000000000017'::uuid,
    null,
    'fixed_sold',
    '{}',
    '[]'::jsonb, '[]'::jsonb,
    58.00, 18.00, 8.00, 0.75, true, 'ebay', 288.00, 41.50, 16.00,
    null,
    'Mains ceramic fuse swapped; all 7 speaker channels verified.',
    true, now() - interval '29 days', now() - interval '24 days'
  ),
  -- Closed 6: ThinkPad X1 Carbon Gen 9 (failed_parted_out on ebay -> -34.00 net, honest failure!)
  (
    '30000000-0000-4000-8000-000000000008'::uuid,
    '00000000-0000-4000-8000-000000000018'::uuid,
    null,
    'failed_parted_out',
    '{}',
    '[]'::jsonb, '[]'::jsonb,
    115.00, 14.00, 22.00, 1.50, false, 'ebay', 148.00, 21.00, 10.00,
    null,
    'Hidden board corrosion around USB-C PD controller. Salvaged LCD lid assembly & keyboard cleanly to cap loss at -$34.',
    true, now() - interval '33 days', now() - interval '27 days'
  )
on conflict (id) do nothing;

-- 8. Resolved Model Predictions for Closed Repairs (drives /analytics calibration telemetry)
insert into public.model_predictions (
  id, listing_id, repair_id, user_id, model_name, model_version,
  feature_snapshot, predicted_value, actual_value, is_bootstrap_prior, is_demo, predicted_at, resolved_at
) values
  (
    '40000000-0000-4000-8000-000000000001'::uuid,
    '20000000-0000-4000-8000-000000000013'::uuid,
    '30000000-0000-4000-8000-000000000003'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    'fix_prob', 'stage3_v1',
    '{"category":"laptop","source":"ebay","repair_tier":"tier_1_modular"}'::jsonb,
    0.8600, 1.0000, false, true, now() - interval '14 days', now() - interval '10 days'
  ),
  (
    '40000000-0000-4000-8000-000000000002'::uuid,
    '20000000-0000-4000-8000-000000000013'::uuid,
    '30000000-0000-4000-8000-000000000003'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    'exit_price', 'stage3_v1',
    '{"category":"laptop","source":"ebay","working_median_price":320}'::jsonb,
    308.0000, 315.0000, false, true, now() - interval '14 days', now() - interval '10 days'
  ),
  (
    '40000000-0000-4000-8000-000000000003'::uuid,
    '20000000-0000-4000-8000-000000000014'::uuid,
    '30000000-0000-4000-8000-000000000004'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    'fix_prob', 'stage3_v1',
    '{"category":"pc_gpu","source":"ebay","repair_tier":"tier_1_modular"}'::jsonb,
    0.7800, 1.0000, false, true, now() - interval '18 days', now() - interval '13 days'
  ),
  (
    '40000000-0000-4000-8000-000000000004'::uuid,
    '20000000-0000-4000-8000-000000000014'::uuid,
    '30000000-0000-4000-8000-000000000004'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    'exit_price', 'stage3_v1',
    '{"category":"pc_gpu","source":"ebay","working_median_price":410}'::jsonb,
    395.0000, 410.0000, false, true, now() - interval '18 days', now() - interval '13 days'
  ),
  (
    '40000000-0000-4000-8000-000000000005'::uuid,
    '20000000-0000-4000-8000-000000000015'::uuid,
    '30000000-0000-4000-8000-000000000005'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    'fix_prob', 'stage3_v1',
    '{"category":"phone_tablet","source":"fb_marketplace","repair_tier":"tier_1_modular"}'::jsonb,
    0.8100, 1.0000, false, true, now() - interval '22 days', now() - interval '17 days'
  ),
  (
    '40000000-0000-4000-8000-000000000006'::uuid,
    '20000000-0000-4000-8000-000000000015'::uuid,
    '30000000-0000-4000-8000-000000000005'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    'exit_price', 'stage3_v1',
    '{"category":"phone_tablet","source":"fb_marketplace","working_median_price":420}'::jsonb,
    405.0000, 395.0000, false, true, now() - interval '22 days', now() - interval '17 days'
  ),
  (
    '40000000-0000-4000-8000-000000000007'::uuid,
    '20000000-0000-4000-8000-000000000016'::uuid,
    '30000000-0000-4000-8000-000000000006'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    'fix_prob', 'stage3_v1',
    '{"category":"console","source":"shopgoodwill","repair_tier":"tier_1_modular"}'::jsonb,
    0.7900, 1.0000, false, true, now() - interval '25 days', now() - interval '20 days'
  ),
  (
    '40000000-0000-4000-8000-000000000008'::uuid,
    '20000000-0000-4000-8000-000000000016'::uuid,
    '30000000-0000-4000-8000-000000000006'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    'exit_price', 'stage3_v1',
    '{"category":"console","source":"shopgoodwill","working_median_price":365}'::jsonb,
    350.0000, 340.0000, false, true, now() - interval '25 days', now() - interval '20 days'
  ),
  (
    '40000000-0000-4000-8000-000000000009'::uuid,
    '20000000-0000-4000-8000-000000000017'::uuid,
    '30000000-0000-4000-8000-000000000007'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    'fix_prob', 'stage3_v1',
    '{"category":"audio","source":"gsa_auctions","repair_tier":"tier_1_modular"}'::jsonb,
    0.8300, 1.0000, false, true, now() - interval '29 days', now() - interval '24 days'
  ),
  (
    '40000000-0000-4000-8000-000000000010'::uuid,
    '20000000-0000-4000-8000-000000000017'::uuid,
    '30000000-0000-4000-8000-000000000007'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    'exit_price', 'stage3_v1',
    '{"category":"audio","source":"gsa_auctions","working_median_price":295}'::jsonb,
    282.0000, 288.0000, false, true, now() - interval '29 days', now() - interval '24 days'
  ),
  (
    '40000000-0000-4000-8000-000000000011'::uuid,
    '20000000-0000-4000-8000-000000000018'::uuid,
    '30000000-0000-4000-8000-000000000008'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    'fix_prob', 'stage3_v1',
    '{"category":"laptop","source":"ebay","repair_tier":"tier_1_modular"}'::jsonb,
    0.7100, 0.0000, false, true, now() - interval '33 days', now() - interval '27 days'
  ),
  (
    '40000000-0000-4000-8000-000000000012'::uuid,
    '20000000-0000-4000-8000-000000000018'::uuid,
    '30000000-0000-4000-8000-000000000008'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    'exit_price', 'stage3_v1',
    '{"category":"laptop","source":"ebay","working_median_price":450}'::jsonb,
    160.0000, 148.0000, false, true, now() - interval '33 days', now() - interval '27 days'
  )
on conflict (id) do nothing;
