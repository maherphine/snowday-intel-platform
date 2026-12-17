// Explicitly map public school districts only. Short names are accepted only from
// the reviewed media indexes. Campus-specific notices and K-8 subsets are skipped.
const aliases = {
  "Francis Howell": ["francis howell", "francis howell r 3"],
  "Fort Zumwalt": ["fort zumwalt", "fort zumwalt r 2"],
  Wentzville: ["wentzville", "wentzville r 4"],
  "Orchard Farm": ["orchard farm", "orchard farm r 5"],
  "St. Charles": ["city of st charles", "st charles city"],
  Washington: [
    "washington missouri",
    "washington public",
    "washington mo",
    "washington",
  ],
  Rockwood: ["rockwood", "rockwood r 6"],
  Parkway: ["parkway"],
  Troy: ["troy r 3"],
  "Wright City": ["wright city r 2"],
  Warrenton: ["warrenton", "warren county r 3"],
  Affton: ["affton", "affton 101"],
  "St. Louis Public Schools": ["st louis public", "st louis city public"],
  "Ferguson-Florissant": ["ferguson florissant", "ferguson florissant r 2"],
  "Maplewood-Richmond Heights": ["maplewood richmond heights"],
  "University City": ["of university city", "university city"],
  Lindbergh: ["lindbergh", "lindbergh r 8"],
  Mehlville: ["mehlville", "mehlville r 9"],
  Pattonville: ["pattonville", "pattonville r 3"],
  Kirkwood: ["kirkwood", "kirkwood public", "kirkwood r 7"],
  Brentwood: ["brentwood", "brentwood public"],
  Clayton: ["clayton", "clayton public"],
  Rolla: ["rolla public"],
  "De Soto": ["desoto", "de soto"],
  Sullivan: ["sullivan", "sullivan c 2"],
  "Pike County R-3": [
    "pike county r 3",
    "clopton pike county r 3",
    "clopton r 3",
  ],
  "Crawford County R-1": [
    "crawford county r 1",
    "crawford county r 1 bourbon",
    "crawford co r 1 bourbon",
  ],
  "Crawford County R-2": [
    "crawford county r 2",
    "crawford county r 2 cuba",
    "crawford co r 2 cuba",
  ],
  "Gasconade County R-1": ["gasconade co r 1 hermann", "hermann public"],
  "Hillsboro IL 3": ["hillsboro cu 3", "hillsboro il cu 3"],
  "Hillsboro R-3": ["hillsboro r 3"],
  "Meramec Valley": ["meramec valley r 3", "meramec valley r 3 pacific"],
  "Montgomery County R-2": [
    "montgomery co mo r 2",
    "montgomery co r 2",
    "montgomery co rii",
    "montgomery county r 2",
  ],
  "Valley R-6": ["valley r 6", "valley r 6 caledonia"],
  "St. Clair R-13": ["st clair r 13", "st clair r 13 st clair"],
  "Phelps County R-3": ["phelps co r 3", "phelps county r 3"],
  "North St. Francois County R-1": [
    "north st francois county r 1",
    "north st francois co r 1",
  ],
  "Ste. Genevieve County R-2": [
    "ste genevieve co r 2",
    "ste genevieve county r 2",
  ],
  "Steelville R-3": ["steelville r 3", "steelville mo r 3"],
  "South Iron R-1": ["south iron county r 1", "south iron r 1"],
  "Central 104": ["central 104", "central 104 o fallon il"],
  "Belleville 118": ["belleville 118", "belleville public 118"],
  "Belleville Township 201": [
    "belleville twnshp h s 201",
    "belleville twp hs 201",
  ],
  "Bond County 2": ["bond co cu 2", "bond county cu 2"],
  "Brooklyn 188": ["brooklyn lovejoy 188", "brooklyn unit 188"],
  "Chester 139": ["chester 139", "chester cu 139", "chester cu 139 chester"],
  "East Alton-Wood River 14": [
    "east alton wood river 14",
    "east alton wood river h s 14",
    "east alton wood river chsd 14",
  ],
  "Granite City 9": [
    "granite city",
    "granite city cu",
    "granite city cu 9",
    "granite city cu no 9",
  ],
  "Litchfield 12": [
    "litchfield cu 12",
    "litchfield cusdistrict 12",
    "litchfield public",
  ],
  "Mount Olive 5": ["mt olive 5", "mt olive cu 5", "mount olive cu 5"],
  "Nashville 99": [
    "nashville 99",
    "nashville comm h s 99",
    "nashville comm high 99",
  ],
  "Jersey 100": ["jersey 100", "jersey cu 100", "jerseyville cu sd 100"],
  "Perry County 32": ["perry county 32", "perry county no 32"],
  "St. Libory 30": ["st libory 30", "st libory cons 30"],
  "O'Fallon 90": ["o fallon cc 90"],
  "O'Fallon Township 203": ["o fallon township h s 203"],
  "Central R-3 Park Hills": ["central r 3 park hills"],
};
export const core = Object.keys(aliases).slice(0, 11);
const exact = new Map(
  Object.entries(aliases).flatMap(([label, keys]) =>
    keys.map((k) => [k, label]),
  ),
);
const plain = [
  "Bayless",
  "Normandy",
  "Hazelwood",
  "New Haven",
  "Jennings",
  "Riverview Gardens",
  "Ritenour",
  "Hancock Place",
  "Ladue",
  "Valley Park",
  "Webster Groves",
];
for (const name of plain) exact.set(name.toLowerCase(), name);
const numbers = new Set(
  "altamont 10|alton 11|ashley 15|belle valley 119|bethalto 8|bethel 82|bluford 114|brownstown 201|brussels 42|bunker hill 8|cahokia 187|calhoun 40|carlinville 1|carrollton 1|central city 133|centralia elementary 135|centralia high 200|collinsville 10|columbia 4|coulterville 1|dupo 196|east alton 13|east st louis 189|edwardsville 7|field 3|freeburg 70|freeburg high 77|gillespie 7|grand prairie 6|grant 110|greenfield 10|harmony 175|high mount 116|highland 5|hoyleton 29|irvington 11|iuka 7|kell 2|lebanon 9|madison 12|marissa 40|mascoutah 19|millstadt 160|mulberry grove 1|nashville 49|new athens 60|nokomis 22|north greene 3|north wamac 186|northwestern 2|oakdale 1|odin 122|panhandle 2|patoka 100|pinckneyville 204|pontiac w holliday 105|prairie du rocher 134|raccoon 1|ramsey 204|red bud 132|rome 2|roxana 1|s central 401|salem elementary 111|sandoval 501|selmaville 10|shiloh village 85|signal hill 181|smithton 130|southwestern 9|sparta 140|st elmo 202|staunton 6|steeleville 138|triad 2|valmeyer 3|vandalia 203|venice 3|virden 4|waterloo 5|wesclin 3|west washington co 10|whiteside 115|willow grove 46|wolf branch 113|wood river hartford elem 15".split(
    "|",
  ),
);
const missouri = new Set(
  "arcadia valley r 2|belleview r 3|bismarck r 5|boncl r 10|bowling green r 1|bunker r 3|centerville r 1|dent phelps r 3|dunklin r 5|elsberry r 2|farmington r 7|festus r 6|fox c 6|franklin county r 2|fredericktown r 1|gasconade county r 2|grandview r 2|iron county c 4|jefferson county r 7|lesterville r 4|lonedell r 14|louisiana r 2|maries county r 2|newburg r 2|northwest r 1|potosi r 3|richwoods r 7|silex r 1|southern reynolds county r 2|spring bluff r 15|st james r 1|strain japan r 16|sunrise r 9|union r 11|warren county r 3|windsor c 1|winfield r 4".split(
    "|",
  ),
);
export function identify(key) {
  if (exact.has(key)) return exact.get(key);
  const number = key.replace(/ (?:comm|community|cu|cc|cons|unit) /, " ");
  const normalized = missouri.has(key)
    ? key
    : numbers.has(number)
      ? number
      : null;
  return normalized
    ?.replace(/\b[a-z]/g, (x) => x.toUpperCase())
    .replace(/ ([RC]) (\d+)$/, " $1-$2");
}
