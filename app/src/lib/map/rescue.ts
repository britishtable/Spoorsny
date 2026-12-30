/**
 * Who to call, per region: the emergency sheet reads the region the hiker is in, so a region
 * outside the Western Cape never shows the Western Cape's rescue number.
 *
 * A region has one set per country it reaches: the two Drakensberg regions take in the Lesotho
 * plateau and give both countries' numbers, South Africa's first (which one goes first by where the
 * hiker stands is a later step). Every line is sourced and dated. The new nine regions' numbers come
 * only from the reviewed research (KaapSpoor-reviews places-research regions-2026-12-22
 * <region>.reviewed.json); a number that file lists under `conflicts` is left out.
 */
export interface RescueSource { title: string; url: string }
export interface RescueLine { name: string; number: string; source: RescueSource }
export interface RescueSet {
  country: 'ZA' | 'LS';
  /** Shown above the set when a region has more than one country. */
  countryName: string;
  lines: RescueLine[];
  /** One short line under the numbers, e.g. that rescue is free. */
  note: string | null;
  /** When the numbers were last read at their sources (YYYY-MM-DD). */
  checked: string;
}

const WC_GOV: RescueSource = {
  title: 'Western Cape Government, "Know who you can call in an emergency"',
  url: 'https://www.westerncape.gov.za/local-government/know-who-you-can-call-emergency'
};
const SANEWS: RescueSource = {
  title: 'SAnews, travel tips for local and international visitors',
  url: 'https://www.sanews.gov.za/south-africa/travel-tips-local-international-visitors'
};
const NSRI_EOC: RescueSource = {
  title: 'NSRI, Emergency Operations Centre',
  url: 'https://www.nsri.org.za/rescue/emergency-operations-centre/'
};
const MCSA_V28: RescueSource = {
  title: 'MCSA, Search and Rescue teams v28 (correct as of August 2026)',
  url: 'https://southcape.mcsa.org.za/wp-content/uploads/2026/09/MCSA-Search-and-rescue-teams-v28.pdf'
};
const FS_HEALTH: RescueSource = {
  title: 'Free State Department of Health, EMS pamphlet',
  url: 'https://www.health.fs.gov.za/files/publications/emergency-medical-service/EMS%20Pamphlet%20(English).pdf'
};
const LMPS: RescueSource = { title: 'Lesotho Mounted Police Service, Contact us', url: 'https://lmps.org.ls/contact-us-2/' };

const MSUNDUZI: RescueSource = {
  title: 'Msunduzi Municipality, Emergency Numbers (undated; read 24 December 2026)',
  url: 'https://www.msunduzi.gov.za/site/emergencynumbers/'
};

const POLICE: RescueLine = { name: 'Police', number: '10111', source: SANEWS };
const AMBULANCE: RescueLine = { name: 'Ambulance and fire', number: '10177', source: SANEWS };
const MCSA_GAUTENG: RescueLine[] = [
  { name: 'Mountain rescue, MCSA Gauteng (standby 1). Say "Mountain Rescue Emergency".', number: '074 125 1385', source: MCSA_V28 },
  { name: 'Mountain rescue, MCSA Gauteng (standby 2)', number: '074 163 3952', source: MCSA_V28 }
];

/**
 * The Western Cape's set, re-read 2026-12-22 for the Garden Route's research: Wilderness Search
 * and Rescue, and 112 from any cell phone.
 */
const WESTERN_CAPE: RescueSet = {
  country: 'ZA', countryName: 'South Africa',
  lines: [
    { name: 'Wilderness Search and Rescue (Western Cape)', number: '021 937 0300', source: WC_GOV },
    { name: 'Emergency, from any cell phone', number: '112', source: WC_GOV }
  ],
  note: 'Wilderness rescue in the Western Cape is free.',
  checked: '2026-12-22'
};

/** Anywhere in South Africa outside every region: the national lines. */
export const NATIONAL: RescueSet = {
  country: 'ZA', countryName: 'South Africa',
  lines: [{ name: 'Emergency, from any cell phone', number: '112', source: WC_GOV }, POLICE, AMBULANCE],
  note: null,
  checked: '2026-12-22'
};

/** Lesotho, from the police's own page (undated). The two Drakensberg regions and Golden Gate reach into it. */
const LESOTHO: RescueSet = {
  country: 'LS', countryName: 'Lesotho',
  lines: [
    { name: 'Police, toll free', number: '112', source: LMPS },
    { name: 'Police Headquarters', number: '+266 2232 2099', source: LMPS },
    { name: 'Police Response Team', number: '+266 6303 5900', source: LMPS },
    { name: 'Fire and Rescue', number: '+266 2231 7163', source: LMPS }
  ],
  note: 'The Government of Canada (15 Oct 2026) says there is no reliable mountain rescue service in Lesotho.',
  checked: '2026-12-22'
};

const KZN_DUTY: RescueLine = {
  name: 'Mountain rescue, KwaZulu-Natal EMS duty cell. Say it is a mountain rescue.', number: '072 139 4091', source: MCSA_V28
};

/**
 * The Wild Coast and Pondoland. The province's mountain rescue team is in Gqeberha; the same list
 * says the KwaZulu-Natal team "also provides assistance" here, so its duty cell is given as well.
 * The reserves' own office numbers are on their cards: none is said to be an emergency line. The
 * municipalities' disaster numbers are left out, as their pages give no hours.
 */
const WILD_COAST: RescueSet = {
  country: 'ZA', countryName: 'South Africa',
  lines: [
    { name: 'Mountain rescue, MCSA Eastern Province (Gqeberha). Say "Mountain Rescue Emergency".', number: '041 585 1555', source: MCSA_V28 },
    { name: 'Mountain rescue standby, MCSA Eastern Province', number: '073 755 2250', source: MCSA_V28 },
    KZN_DUTY,
    { name: 'NSRI sea rescue, Emergency Operations Centre', number: '087 094 9774', source: NSRI_EOC },
    { name: 'Ambulance and fire (also mountain rescue)', number: '10177', source: SANEWS },
    POLICE,
    { name: 'Emergency, from a cell phone', number: '112', source: NSRI_EOC }
  ],
  note: "The Mountain Club's list says the KwaZulu-Natal team also helps on the Wild Coast, depending on the incident.",
  checked: '2026-12-25'
};

export const RESCUE: Record<string, RescueSet[]> = {
  'cape-town': [WESTERN_CAPE],
  'hex-river': [WESTERN_CAPE],
  'cape-winelands': [WESTERN_CAPE],
  cederberg: [WESTERN_CAPE],
  overberg: [WESTERN_CAPE],
  'garden-route': [WESTERN_CAPE],
  'little-karoo': [WESTERN_CAPE],
  'groot-winterhoek': [WESTERN_CAPE],
  'west-coast': [{
    ...WESTERN_CAPE,
    lines: [...WESTERN_CAPE.lines, { name: 'NSRI sea rescue', number: '087 094 9774', source: WC_GOV }]
  }],
  magaliesberg: [{
    country: 'ZA', countryName: 'South Africa',
    lines: [
      ...MCSA_GAUTENG, POLICE, AMBULANCE,
      { name: 'Kgaswane Mountain Reserve, after hours (the reserve only)', number: '084 619 8845',
        source: { title: 'Parks North West, Kgaswane Mountain Reserve', url: 'https://www.parksnorthwest.co.za/kgaswane-mountain-reserve' } }
    ],
    note: null,
    checked: '2026-12-22'
  }],
  'mpumalanga-escarpment': [{
    country: 'ZA', countryName: 'South Africa',
    lines: [...MCSA_GAUTENG, POLICE, AMBULANCE, { name: 'Emergency, from a cell phone', number: '112', source: FS_HEALTH }],
    note: 'The Gauteng mountain rescue team also covers Mpumalanga, and may refer a call to a closer team.',
    checked: '2026-12-22'
  }],
  amathole: [{
    country: 'ZA', countryName: 'South Africa',
    lines: [
      { name: 'Mountain rescue, MCSA Eastern Province (Gqeberha). Say "Mountain Rescue Emergency".', number: '041 585 1555', source: MCSA_V28 },
      { name: 'Mountain rescue standby, MCSA Eastern Province', number: '073 755 2250', source: MCSA_V28 },
      { name: 'Ambulance and fire (also mountain rescue)', number: '10177', source: SANEWS },
      POLICE,
      { name: 'Emergency, from a cell phone', number: '112', source: NSRI_EOC }
    ],
    note: null,
    checked: '2026-12-22'
  }],
  'drakensberg-north': [{
    country: 'ZA', countryName: 'South Africa',
    lines: [
      KZN_DUTY,
      { name: 'Monks Cowl emergency, Ezemvelo (Monks Cowl only)', number: '036 468 1103',
        source: { title: 'Ezemvelo, Monks Cowl Walks & Hikes Guide', url: 'https://cdra.co.za/wp-content/uploads/2023/06/MONKS-COWL-VISITOR-GUIDE.pdf' } },
      { ...MCSA_GAUTENG[0], name: 'Mountain rescue, MCSA Gauteng (standby 1), for the Free State side' },
      MCSA_GAUTENG[1],
      { name: 'Free State ambulance (billed)', number: '051 407 6000', source: FS_HEALTH },
      POLICE, AMBULANCE,
      { name: 'Emergency, from a cell phone', number: '112', source: FS_HEALTH }
    ],
    note: null,
    checked: '2026-12-22'
  }, LESOTHO],
  'drakensberg-south': [{
    country: 'ZA', countryName: 'South Africa',
    lines: [KZN_DUTY, POLICE, AMBULANCE, { name: 'Emergency, from a cell phone', number: '112', source: NSRI_EOC }],
    note: null,
    checked: '2026-12-22'
  }, LESOTHO],
  // The Free State lines read for the Northern Drakensberg's Free State side, and the park's own
  // reception (SANParks' contact page lists no emergency number). South of the Caledon the box
  // is Lesotho, so its set follows.
  'golden-gate': [{
    country: 'ZA', countryName: 'South Africa',
    lines: [
      ...MCSA_GAUTENG,
      { name: 'Free State ambulance (billed)', number: '051 407 6000', source: FS_HEALTH },
      POLICE, AMBULANCE,
      { name: 'Emergency, from a cell phone', number: '112', source: FS_HEALTH },
      { name: 'Golden Gate park reception, daily 07:00 to 17:30 (the park only; not an emergency line)', number: '058 255 1000',
        source: { title: 'SANParks, Golden Gate Highlands National Park, Contact (modified 17 April 2026)', url: 'https://www.sanparks.org/parks/golden-gate-highlands/contact' } }
    ],
    note: 'The Gauteng mountain rescue team also assists in the Free State, and may refer a call to a closer team.',
    checked: '2026-12-22'
  }, LESOTHO],
  // A city: the municipality's own emergency line first, then the province's mountain rescue duty
  // cell for the gorges, the national lines, and sea rescue for the beachfront. Krantzkloof's
  // number is the one its own site asks visitors to carry.
  durban: [{
    country: 'ZA', countryName: 'South Africa',
    lines: [
      { name: 'eThekwini emergency services (fire, rescue, metro police)', number: '031 361 0000',
        source: { title: "eThekwini Municipality, eThekwini's Important Numbers (2025)", url: 'https://durban.gov.za/uploads/0000/6/2025/10/03/importantnumbers.pdf' } },
      KZN_DUTY,
      { name: 'Krantzkloof Nature Reserve emergency contact (the reserve only)', number: '031 941 4070',
        source: { title: 'Krantzkloof Nature Reserve, conditions of entry (read 24 December 2026)', url: 'https://kknr.org.za/' } },
      POLICE, AMBULANCE,
      { name: 'Emergency, from a cell phone', number: '112', source: NSRI_EOC },
      { name: 'NSRI sea rescue', number: '087 094 9774', source: NSRI_EOC }
    ],
    note: null,
    checked: '2026-12-24'
  }],
  // The Eastern Cape lines as read for Amathole (the MCSA's first number is Gqeberha's own, and
  // the municipality's trail pages give the same number for fire and for search and rescue), with
  // the NSRI's operations centre for the coast. A reserve manager's cell phone, which the
  // municipality's trail pages also give, is on that reserve's card, not here.
  'nelson-mandela-bay': [{
    country: 'ZA', countryName: 'South Africa',
    lines: [
      { name: 'Mountain rescue, MCSA Eastern Province (Gqeberha). Say "Mountain Rescue Emergency".', number: '041 585 1555', source: MCSA_V28 },
      { name: 'Mountain rescue standby, MCSA Eastern Province', number: '073 755 2250', source: MCSA_V28 },
      { name: 'NSRI sea rescue, Emergency Operations Centre', number: '087 094 9774', source: NSRI_EOC },
      { name: 'Ambulance and fire (also mountain rescue)', number: '10177', source: SANEWS },
      POLICE,
      { name: 'Emergency, from a cell phone', number: '112', source: NSRI_EOC }
    ],
    note: null,
    checked: '2026-12-24'
  }],
  // Limpopo has no mountain rescue team of its own on the MCSA's list, which says the Gauteng team
  // assists there. No page of the province's own ambulance service could be read, so the national
  // line stands. All read again on 2026-12-24.
  magoebaskloof: [{
    country: 'ZA', countryName: 'South Africa',
    lines: [...MCSA_GAUTENG, POLICE, AMBULANCE, { name: 'Emergency, from a cell phone', number: '112', source: NSRI_EOC }],
    note: 'The Gauteng mountain rescue team also assists in Limpopo, and may refer a call to a closer team.',
    checked: '2026-12-24'
  }],
  // The province's mountain rescue duty cell first, for the uMngeni valley and the Karkloof. Then
  // each town's own line: Pietermaritzburg's fire service says it does rescue from steep slopes and
  // water; uMngeni's control room is the number the municipality gives for accidents, floods and
  // fires. Reserve managers' and farmers' cell phones are on their own place's card, not here.
  'kzn-midlands': [{
    country: 'ZA', countryName: 'South Africa',
    lines: [
      KZN_DUTY,
      { name: 'Msunduzi fire and rescue emergencies, 24 hours (Pietermaritzburg)', number: '033 845 5911', source: MSUNDUZI },
      { name: 'Msunduzi fire and rescue emergencies, second line', number: '080 003 3911', source: MSUNDUZI },
      { name: 'uMngeni Municipality control room (Howick: accidents, floods, fires)', number: '033 239 9276',
        source: { title: 'uMngeni Local Municipality, Community Services and Public Safety (undated; read 24 December 2026)', url: 'https://umngeni.gov.za/community-service/' } },
      POLICE, AMBULANCE,
      { name: 'Emergency, from a cell phone', number: '112', source: NSRI_EOC }
    ],
    note: null,
    checked: '2026-12-24'
  }],
  // The province's mountain rescue duty cell first, for the two gorges, then the national lines, and
  // sea rescue for the coast. eThekwini's line is last: its municipality ends just south of Umkomaas,
  // and the gorges are far beyond it. The disaster centres of uMdoni and the Ugu district are left
  // out: uMdoni's page prints their numbers without hours and does not say they answer a call for
  // rescue. No line was read for Port Shepstone's own fire service.
  'kzn-south-coast': [{
    country: 'ZA', countryName: 'South Africa',
    lines: [
      KZN_DUTY, POLICE, AMBULANCE,
      { name: 'Emergency, from a cell phone', number: '112', source: NSRI_EOC },
      { name: 'NSRI sea rescue', number: '087 094 9774', source: NSRI_EOC },
      { name: 'eThekwini emergency services (Amanzimtoti to Umkomaas only)', number: '031 361 0000',
        source: { title: "eThekwini Municipality, eThekwini's Important Numbers (2025)", url: 'https://durban.gov.za/uploads/0000/6/2025/10/03/importantnumbers.pdf' } }
    ],
    note: null,
    checked: '2026-12-25'
  }],
  'wild-coast': [WILD_COAST],
  pondoland: [WILD_COAST],
  // The Eastern Province team, as for Nelson Mandela Bay and Amathole (read again in the MCSA's
  // list v28 on 2026-12-25). The reserve's office numbers are on its card: none is an emergency line.
  baviaanskloof: [{
    country: 'ZA', countryName: 'South Africa',
    lines: [
      { name: 'Mountain rescue, MCSA Eastern Province (Gqeberha). Say "Mountain Rescue Emergency".', number: '041 585 1555', source: MCSA_V28 },
      { name: 'Mountain rescue standby, MCSA Eastern Province', number: '073 755 2250', source: MCSA_V28 },
      { name: 'Ambulance and fire (also mountain rescue)', number: '10177', source: SANEWS },
      POLICE,
      { name: 'Emergency, from a cell phone', number: '112', source: NSRI_EOC }
    ],
    note: 'Go Baviaans, which runs the Leopard Trail: "There is no cell phone reception on the trail". It says its groups are given a satellite phone.',
    checked: '2026-12-25'
  }],
  // Limpopo, as for Magoebaskloof (read again in the MCSA's list v28 on 2026-12-25): it lists no
  // team based in the province. A lodge's or farm's phone is on its own card, not here.
  soutpansberg: [{
    country: 'ZA', countryName: 'South Africa',
    lines: [...MCSA_GAUTENG, POLICE, AMBULANCE, { name: 'Emergency, from a cell phone', number: '112', source: NSRI_EOC }],
    note: 'The Gauteng mountain rescue team also assists in Limpopo, and may refer a call to a closer team.',
    checked: '2026-12-25'
  }]
};

/** A region's sets, South Africa's first. Throws for a region with none, which a test catches. */
export function rescueFor(regionId: string): RescueSet[] {
  const sets = RESCUE[regionId];
  if (!sets) throw new Error(`no rescue numbers for region ${regionId}`);
  return sets;
}

/**
 * What the sheet shows: the region's own sets, or the national lines outside every region (or
 * for an id this build does not know, e.g. one stored by a newer version). Never throws: it is
 * read in an emergency.
 */
export function rescueAt(regionId: string | null): RescueSet[] {
  return (regionId && RESCUE[regionId]) || [NATIONAL];
}
