export const districts = {
  fhsd: {
    name: "Francis Howell",
    zone: "America/Chicago",
    office: "LSX",
    radar: "KLSX",
    official: "https://www.fhsdschools.org/",
    listings: "https://www.ksdk.com/closings",
    match:
      /^Francis Howell(?: R[- ]?(?:III|3))?(?: School District| Schools| District| SD| Sch\. Dist\.)?$/i,
    routes: "I-64 / I-70 / MO 94 / MO 364 · D / DD / K / N connectors",
    decisionSupport: {
      roadCheckStart: "03:30",
      decisionTarget: "05:00",
      timeLabel: "CT",
      guidanceUrl:
        "https://www.fhsdschools.org/programsservices/facilities-operations/weather-guidelines",
      roadSource: "https://traveler.modot.org/tisreport",
      winterRoadSource:
        "https://mapping.modot.org/arcgis/rest/services/TravelerInformation/TravelerInformationMod/MapServer/26",
      workZoneSource:
        "https://mapping.modot.org/arcgis/rest/services/TravelerInformation/TravelerInformationData/MapServer",
      roadMapEnvelope: {
        xmin: -91.02,
        ymin: 38.45,
        xmax: -90.3,
        ymax: 39.02,
      },
      transportationUrl:
        "https://www.fhsdschools.org/programsservices/transportation",
      transportationAccessNote:
        "FHSD publishes current-year assigned routes in Campus Parent Portal; an account is required. Student-specific stops are not shown.",
      ruralRoadRadiusMiles: 5,
      roadScope:
        "MoDOT reports selected FHSD-area segments of I-64, I-70, MO 94 and MO 364, plus D, DD, K and N connectors and mapped roadway segments within 5 miles of the New Melle and Defiance forecast points. Coverage is not complete school bus-route, neighborhood-street, or pavement-treatment reporting.",
    },
    locations: [
      ["St. Charles", 38.7881, -90.4974, false],
      ["New Melle", 38.7103, -90.8799, true],
      ["Defiance", 38.6303, -90.7812, true],
      ["Weldon Spring", 38.7134, -90.6893, false],
    ],
  },
};
export const district = districts[process.env.DISTRICT || "fhsd"];
if (!district) throw Error("Unknown district");
