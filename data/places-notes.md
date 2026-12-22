# Own outlines: evidence and guesses

Source: OSM extract `region.osm.pbf` (bbox 18.30..18.52 E, 34.37..33.94 S), Copernicus 30 m DEM for the contours and hillshade in the renders.
Every outline is the national park polygon (r338191), cut by real lines and minus the neighbouring places. Hectares are an equal-area approximation at 34 S.

Note: OSM already has `natural=wood` polygons named **Newlands Forest (w751347533, 364 ha)** and **Cecilia Forest (w751347532, 96 ha)**. The places pipeline probably skipped them because they are `natural=wood` rather than park or forest landuse. They are used here as evidence. The Newlands one also covers the slopes above the contour path and Kirstenbosch's upper slopes, and spills outside the park.

Write-ups: each `about` opens with a summary of at most 140 characters (three lines on a phone); its two sentences say what the place is and why you'd go, and the openings were reworded for that (wording only, no facts added, `checked` unchanged).

## Newlands Forest (239 ha, lz 11)
- East/lower edge: the TMNP boundary, which follows the M3 (Union Avenue) from the Newlands Avenue junction to just below Princess Anne Avenue. **Evidence.**
- Upper edge: the Contour Path (there is a ~60 m gap in OSM near Newlands Ravine, closed straight). **Evidence.**
- North edge (Rhodes Memorial side): the north edge of OSM's Newlands Forest wood polygon, from where Newlands Ravine meets the contour path, running east to the M3 near Princess Anne Ave. The last ~400 m from the wood's NE lobe to the M3 is a straight convex-hull line. **Mostly evidence; that last stretch is a guess.**
- The reservoir/water-works pocket between the wood and the M3 is filled in (it is inside the park). **Judgement call.**
- South edge: Kirstenbosch's northern boundary (r2034100) up to its apex, then a **straight guessed line** from the apex NW to the nearest point on the contour path (~450 m). The wood above Kirstenbosch (Skeleton Gorge/Nursery side) is left out.

## Cecilia Forest (95 ha, lz 12)
- Lower edge: the TMNP boundary along Rhodes Drive (M63), including the wooded strip between the two Rhodes Drive alignments near Constantia Nek. **Evidence.**
- Upper edge: the Contour Path to Constantia Nek (a 5 m snap at the Nek). **Evidence.**
- North: Kirstenbosch's southern boundary. This includes a narrow, mostly unwooded wedge between Kirstenbosch and the contour path up to ~(18.4219, -33.9930). **Including that wedge is a guess.**
- Matches OSM's wood polygon closely; the wood's bit above the contour path (under Spilhaus Buttress) is cut off.

## Upper Tokai (570 ha, lz 11), id `upper-tokai`
- Lower Tokai (w466197109) and the OSM "Tokai Forest" w1564542316 (which lies inside Lower Tokai) are not overlapped.
- East: the TMNP boundary around the Tokai Manor pocket. Tokai Road (residential) cuts off the 85 ha park strip north of the road between the Manor and Lower Tokai. South of the road, the arboretum (Lister's) and the picnic area are kept up to just short of Orpen Road. **Leaving that strip out is a guess: it may belong with Lower Tokai, or with nothing.**
- North-east: the TMNP boundary with the Constantia wine farms (the Vasbyt line, then NW up the farm edge). **Evidence.**
- North: a **straight guessed line** due east at 34.0422 S from the top of the jeep track above the MTB "snake" trails (Cobra/Boomslang/Rhinkals) to the farm boundary.
- Upper/west edge, from north to south: jeep track w160959236 (~380 m), then Elephant's Eye Trail (~450-460 m), then Elephant's Eye Cave (included), then track w30900828 (~560 m) to the Steenberg Ridge Path. **Real paths, but choosing them as the edge is a guess.** Constantiaberg's upper slopes are left unassigned.
- South (Tokai | Silvermine): the Steenberg Ridge Path, then a **straight guessed line** from its east end to the boom gate on "Level 5" (18.4108, -34.0805), then due east to the park boundary. The Silvermine West outline shares exactly this line.
- South-east: the TMNP boundary with Zwaanswyk. **Evidence.**

## Silvermine West (956 ha) and Silvermine East (1,922 ha), lz 11
- The evidence clearly separates them: Ou Kaapse Weg (M64) splits the park, and each side has its own paid boom gate (fee=yes lift gate at 18.4205, -34.0871 = Gate 1 west; lift gate at 18.423, -34.0915 = Gate 2 east). So there are two polygons, split exactly along OKW. OSM has no fence line for either section, so every other edge is the park boundary or a guess.
- West, north edge: shared with Upper Tokai (Steenberg Ridge Path + gate line). Then **guessed**: track w622071919 west to ~(18.3877, -34.065), a straight line to Noordhoek Peak, and a straight line from the peak SE to the park boundary at ~(18.386, -34.078). This leaves out Constantiaberg, Chapman's Peak and the Noordhoek West Ridge slopes. **Where Silvermine West ends here is a guess: SANParks may count Constantiaberg and Noordhoek Peak's west side as part of it.**
- West, other edges: the park boundary (Noordhoek / Silvermine greenbelt side) and OKW. **Evidence.**
- East: OKW on the west; the park boundary along Steenberg/Lakeside, along Boyes Drive (Muizenberg, St James, Kalk Bay), and along the Clovelly/Fish Hoek side down to Trappieskop. **Evidence.** It covers Steenberg peaks, Muizenberg Peak, Kalk Bay Peak, Echo Valley and Trappieskop. The park continues south past Fish Hoek as a separate piece, which is not included. A 107 ha piece of park south-west of the Clovelly road gap is also not included. **Leaving out these two pieces is a guess.**

## Cape of Good Hope (7,875 ha, lz 9)
- North edge: OSM's "Cape of Good Hope Boundary Fence" (w268735707 + w332603610 + w148310782). It runs from the west coast near Scarborough, along the M65 (Plateau Road) to the paid entrance gate, then down to the coast at Smitswinkel Bay. Each end is extended straight to the coast. **Evidence.**
- Coast: the TMNP boundary. **Evidence.**
- Simplified at 20 m (311 vertices); small coves are smoothed.

# Cape Town place entries: facts as fields (2026-12-22)

Fees, gates, hours, dogs, bikes and permits moved out of the prose into `fee`, `gates`, `hours`, `dogs`, `bikes` and `permit`; rules, facilities and safety became lists; dated closures became `alerts` in SANParks' words. Nothing was added that was not in a source.

## Pages re-read
- **Kirstenbosch, Cecilia Forest, Newlands Forest**: every source re-read in full on 2026-12-22; `checked` moved to 2026-12-22.
- **Upper Tokai, Lower Tokai, Table Mountain National Park, Silvermine West, Silvermine East, Cape of Good Hope**: every sanparks.org page answered 403 to the fetcher on 2026-12-22. Without the managing body's pages these entries were only restructured from their own prose (written from those sources on 2026-12-21), and `checked` stays 2026-12-21.

## Left out, and why
- **Kirstenbosch**: the walkway's nickname 'Boomslang' is on none of the SANBI pages as they read now; dropped. "About 13 km from the city centre" is on no page re-read; dropped. (The Tea Room and Moyo restaurant stay: SANBI's Garden rules page says 'Picnic hampers and/or takeaways are available from the Kirstenbosch Tea Room and Moyo restaurant.')
- **Cecilia Forest**: the fee chip says "Free (2022, may have changed)": the only source for it is Cape Town Magazine's January 2022 "Cost: Free". SA-Venues' detail about a fork "dropping back down to the left" was not on the page as re-read; only its "watch out for the forks" is kept.
- **Newlands Forest**: "take all litter out" is on no page re-read; dropped. Paradise is "a group of buildings constructed by the Dutch East India Company as a garrison" (VoiceMap), not a woodcutter's post; corrected. "Busy with mountain bikers" became the dirt tracks VoiceMap says are shared with them. The car-park layout (small one straight ahead, larger past stone posts) was not on the page as re-read; kept as "two dirt car parks".
- **Silvermine West and East, Cape of Good Hope**: their gate hours are from undated pages (Cape Town Magazine; Cape Point Partners), so they stay in the prose with "may have changed" and are not an Hours chip, which cannot carry that caveat.
- **Cape of Good Hope**: no Dogs or Bikes chip. The only dog and cycling words are a 2019 SANParks notice (may have changed), and no page read says where dogs may go here. Cape Town Magazine's undated "My Activity Permit" (a Newlands source) says dogs are "not allowed at all" in the Cape Point section; it is not one of this entry's sources and was not used.
- **Kirstenbosch's Skeleton Gorge false turn** (2023) is from Wilderness Search and Rescue, not SANBI, so it stays a safety line, not an alert.

## Gates
No gate was added: none of the entries' sources name a gate that is not already mapped. Silvermine Gate 2 still has no SANParks page naming it (see its note).

## New wording checked against its source (2026-12-22, final review)
Each fact the rewrite put into new words was re-read on its entry's own source; each is kept, with the line it rests on.
- **Cecilia Forest**, Cecilia Ravine "easy to get lost in": Mountain Meanders wiki, Cecilia Ravine: "It has become very overgrown and it is easy to lose the track (it's NOT a path) and get bushed up."
- **Cecilia Forest**, the waterfall "about 4.3 km and 2 hours return from the car park" (restored): Cape Town Magazine, Cecilia Waterfall hike: "This hike is about 4.3 kilometres", "takes about 2 hours to complete", and "The route starts at the Cecilia Plantation car park along Rhodes Drive".
- **Newlands Forest**, the security guard: Cape Town Magazine, Contour Path: "Take the Newlands Forest turn off from the M3, there's a parking area with a security guard." (VoiceMap also has "a security guard hut at one end" of the pedestrian subway.) Now said as Cape Town Magazine's, at the parking, not at each car park.
- **Newlands Forest**, "Crime on the mountain is always a possibility": VoiceMap, Newlands Forest southern loop, word for word: "Crime on the mountain is always a possibility." and "do not hike alone".
- **Newlands Forest**, Wilderness Search and Rescue 021 937 0300: VoiceMap: "Make sure to program the number of Wilderness Search and Rescue into your phone: (021) 937-0300."
- **Newlands Forest**, dogs and bikes (2026-12-22, owner's ruling): the Level 1 dog and Level 3 bike permits, and the dog leash rule, were only on Cape Town Magazine's undated "My Activity Permit" page. As with Silvermine, no chip and no prose until a SANParks page says them; that page is dropped from the sources. VoiceMap's tracks shared with mountain bikers stays a rule line.
- **Kirstenbosch**, trail lengths: SANBI's own trail pages: Braille "0.45 km long", Boekenhout "0.65 km long", Stinkwood "1.5 km long", Yellowwood "3 km long", Silvertree "7.75 km long".
- **Kirstenbosch**, wheelchair bays: SANBI, Visitor information: "Parking bays for wheelchair users and stop-and-drop zones are provided at Gates 1 and 2." and "There is a stop-and-drop zone at Gate 3".
- **Kirstenbosch**, "Cloud can cover the top without warning" (restored): SANBI, Safety on the mountain: "clouds can descend on the top of Table Mountain blanketing it in mist with no warning."

## Chips taken back to prose
- **Silvermine West** Dogs chip and **Silvermine East** Bikes chip: their only source is an undated Cape Town Magazine page, and a chip cannot say "may have changed". The facts stay in Rules, attributed, with "may have changed".
