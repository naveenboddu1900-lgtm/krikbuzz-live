const fs = require("fs");
const fsp = fs.promises;
const config = require("./config");

const TEAMS = {
  India: [
    "Rohit Sharma",
    "Virat Kohli",
    "Suryakumar Yadav",
    "Rishabh Pant",
    "Hardik Pandya",
    "Ravindra Jadeja",
    "Axar Patel",
    "Jasprit Bumrah",
    "Kuldeep Yadav",
    "Arshdeep Singh",
    "Mohammed Siraj"
  ],
  Australia: [
    "Travis Head",
    "David Warner",
    "Mitchell Marsh",
    "Glenn Maxwell",
    "Marcus Stoinis",
    "Josh Inglis",
    "Pat Cummins",
    "Mitchell Starc",
    "Adam Zampa",
    "Josh Hazlewood",
    "Nathan Ellis"
  ],
  England: [
    "Phil Salt",
    "Jos Buttler",
    "Will Jacks",
    "Harry Brook",
    "Liam Livingstone",
    "Ben Stokes",
    "Moeen Ali",
    "Sam Curran",
    "Jofra Archer",
    "Adil Rashid",
    "Mark Wood"
  ],
  "South Africa": [
    "Quinton de Kock",
    "Reeza Hendricks",
    "Aiden Markram",
    "Heinrich Klaasen",
    "David Miller",
    "Tristan Stubbs",
    "Marco Jansen",
    "Keshav Maharaj",
    "Kagiso Rabada",
    "Anrich Nortje",
    "Tabraiz Shamsi"
  ],
  Pakistan: [
    "Mohammad Rizwan",
    "Babar Azam",
    "Fakhar Zaman",
    "Saim Ayub",
    "Iftikhar Ahmed",
    "Shadab Khan",
    "Imad Wasim",
    "Shaheen Afridi",
    "Naseem Shah",
    "Haris Rauf",
    "Abrar Ahmed"
  ],
  "New Zealand": [
    "Devon Conway",
    "Finn Allen",
    "Kane Williamson",
    "Rachin Ravindra",
    "Daryl Mitchell",
    "Glenn Phillips",
    "Mitchell Santner",
    "Tim Southee",
    "Trent Boult",
    "Lockie Ferguson",
    "Ish Sodhi"
  ],
  "West Indies": [
    "Brandon King",
    "Johnson Charles",
    "Nicholas Pooran",
    "Shai Hope",
    "Rovman Powell",
    "Andre Russell",
    "Romario Shepherd",
    "Jason Holder",
    "Akeal Hosein",
    "Alzarri Joseph",
    "Gudakesh Motie"
  ],
  "Sri Lanka": [
    "Pathum Nissanka",
    "Kusal Mendis",
    "Kamindu Mendis",
    "Charith Asalanka",
    "Angelo Mathews",
    "Dasun Shanaka",
    "Wanindu Hasaranga",
    "Maheesh Theekshana",
    "Matheesha Pathirana",
    "Dushmantha Chameera",
    "Dilshan Madushanka"
  ],
  "India Women": [
    "Smriti Mandhana",
    "Shafali Verma",
    "Harmanpreet Kaur",
    "Jemimah Rodrigues",
    "Richa Ghosh",
    "Deepti Sharma",
    "Pooja Vastrakar",
    "Radha Yadav",
    "Renuka Singh",
    "Shreyanka Patil",
    "Arundhati Reddy"
  ],
  "Australia Women": [
    "Alyssa Healy",
    "Beth Mooney",
    "Ellyse Perry",
    "Tahlia McGrath",
    "Ashleigh Gardner",
    "Grace Harris",
    "Annabel Sutherland",
    "Georgia Wareham",
    "Alana King",
    "Megan Schutt",
    "Kim Garth"
  ],
  Bangladesh: [
    "Litton Das",
    "Tanzid Hasan",
    "Najmul Hossain Shanto",
    "Towhid Hridoy",
    "Shakib Al Hasan",
    "Mushfiqur Rahim",
    "Mahmudullah",
    "Mehidy Hasan Miraz",
    "Taskin Ahmed",
    "Mustafizur Rahman",
    "Shoriful Islam"
  ],
  Afghanistan: [
    "Rahmanullah Gurbaz",
    "Ibrahim Zadran",
    "Azmatullah Omarzai",
    "Hashmatullah Shahidi",
    "Mohammad Nabi",
    "Gulbadin Naib",
    "Rashid Khan",
    "Mujeeb Ur Rahman",
    "Noor Ahmad",
    "Fazalhaq Farooqi",
    "Naveen-ul-Haq"
  ],
  "Chennai Super Kings": [
    "Ruturaj Gaikwad",
    "Devon Conway",
    "Ajinkya Rahane",
    "Shivam Dube",
    "Ravindra Jadeja",
    "MS Dhoni",
    "Moeen Ali",
    "Deepak Chahar",
    "Tushar Deshpande",
    "Matheesha Pathirana",
    "Maheesh Theekshana"
  ],
  "Mumbai Indians": [
    "Rohit Sharma",
    "Ishan Kishan",
    "Suryakumar Yadav",
    "Tilak Varma",
    "Hardik Pandya",
    "Tim David",
    "Mohammad Nabi",
    "Piyush Chawla",
    "Jasprit Bumrah",
    "Gerald Coetzee",
    "Akash Madhwal"
  ],
  "Royal Challengers": [
    "Virat Kohli",
    "Faf du Plessis",
    "Rajat Patidar",
    "Glenn Maxwell",
    "Cameron Green",
    "Dinesh Karthik",
    "Mahipal Lomror",
    "Karn Sharma",
    "Mohammed Siraj",
    "Yash Dayal",
    "Lockie Ferguson"
  ],
  "Kolkata Knight Riders": [
    "Sunil Narine",
    "Phil Salt",
    "Venkatesh Iyer",
    "Shreyas Iyer",
    "Nitish Rana",
    "Rinku Singh",
    "Andre Russell",
    "Ramandeep Singh",
    "Mitchell Starc",
    "Harshit Rana",
    "Varun Chakaravarthy"
  ],
  "India U19": [
    "Vaibhav Suryavanshi",
    "Ayush Mhatre",
    "Andre Siddarth",
    "Mohamed Amaan",
    "KP Karthikeya",
    "Nikhil Kumar",
    "Harvansh Singh",
    "Kiran Chormale",
    "Samarth Nagaraj",
    "Yudhajit Guha",
    "Chetan Sharma"
  ],
  "Australia U19": [
    "Sam Konstas",
    "Harry Dixon",
    "Hugh Weibgen",
    "Harjas Singh",
    "Ryan Hicks",
    "Lachlan Aitken",
    "Raf MacMillan",
    "Charlie Anderson",
    "Tom Straker",
    "Mahli Beardman",
    "Callum Vidler"
  ],
  "England U19": [
    "Theo Wylie",
    "Ben McKinney",
    "Noah Thain",
    "Hamza Shaikh",
    "Luc Benkenstein",
    "Haydon Mustard",
    "Charlie Allison",
    "Farhan Ahmed",
    "Tazeem Ali",
    "Eddie Jack",
    "Sebastian Morgan"
  ],
  "South Africa U19": [
    "Lhuan-dre Pretorius",
    "Steve Stolk",
    "David Teeger",
    "Richard Seletswane",
    "Dewan Marais",
    "Juan James",
    "Romashan Pillay",
    "Riley Norton",
    "Tristan Luus",
    "Kwena Maphaka",
    "Ntando Zuma"
  ],
  "Mumbai Indians Women": [
    "Hayley Matthews",
    "Yastika Bhatia",
    "Nat Sciver-Brunt",
    "Harmanpreet Kaur",
    "Amelia Kerr",
    "Pooja Vastrakar",
    "Amanjot Kaur",
    "S Sajana",
    "Shabnim Ismail",
    "Saika Ishaque",
    "Jintimani Kalita"
  ],
  "RCB Women": [
    "Smriti Mandhana",
    "Sophie Devine",
    "Ellyse Perry",
    "Richa Ghosh",
    "Georgia Wareham",
    "Shreyanka Patil",
    "Sophie Molineux",
    "Asha Sobhana",
    "Renuka Singh",
    "Ekta Bisht",
    "Kate Cross"
  ]
};

const BOWLERS = {
  India: ["Jasprit Bumrah", "Arshdeep Singh", "Mohammed Siraj", "Hardik Pandya", "Kuldeep Yadav"],
  Australia: ["Pat Cummins", "Mitchell Starc", "Josh Hazlewood", "Adam Zampa", "Mitchell Marsh"],
  England: ["Jofra Archer", "Mark Wood", "Adil Rashid", "Sam Curran", "Moeen Ali"],
  "South Africa": ["Kagiso Rabada", "Anrich Nortje", "Marco Jansen", "Keshav Maharaj", "Tabraiz Shamsi"],
  Pakistan: ["Shaheen Afridi", "Naseem Shah", "Haris Rauf", "Shadab Khan", "Abrar Ahmed"],
  "New Zealand": ["Trent Boult", "Tim Southee", "Lockie Ferguson", "Mitchell Santner", "Ish Sodhi"],
  "West Indies": ["Alzarri Joseph", "Andre Russell", "Akeal Hosein", "Jason Holder", "Gudakesh Motie"],
  "Sri Lanka": ["Matheesha Pathirana", "Wanindu Hasaranga", "Maheesh Theekshana", "Dushmantha Chameera", "Dilshan Madushanka"],
  "India Women": ["Renuka Singh", "Deepti Sharma", "Pooja Vastrakar", "Radha Yadav", "Shreyanka Patil"],
  "Australia Women": ["Megan Schutt", "Ellyse Perry", "Ashleigh Gardner", "Georgia Wareham", "Alana King"],
  Bangladesh: ["Taskin Ahmed", "Mustafizur Rahman", "Shoriful Islam", "Shakib Al Hasan", "Mehidy Hasan Miraz"],
  Afghanistan: ["Rashid Khan", "Fazalhaq Farooqi", "Naveen-ul-Haq", "Mujeeb Ur Rahman", "Mohammad Nabi"],
  "Chennai Super Kings": ["Deepak Chahar", "Matheesha Pathirana", "Ravindra Jadeja", "Maheesh Theekshana", "Tushar Deshpande"],
  "Mumbai Indians": ["Jasprit Bumrah", "Hardik Pandya", "Gerald Coetzee", "Piyush Chawla", "Akash Madhwal"],
  "Royal Challengers": ["Mohammed Siraj", "Yash Dayal", "Lockie Ferguson", "Glenn Maxwell", "Karn Sharma"],
  "Kolkata Knight Riders": ["Mitchell Starc", "Sunil Narine", "Varun Chakaravarthy", "Andre Russell", "Harshit Rana"],
  "India U19": ["Yudhajit Guha", "Chetan Sharma", "Samarth Nagaraj", "Kiran Chormale", "KP Karthikeya"],
  "Australia U19": ["Callum Vidler", "Mahli Beardman", "Tom Straker", "Charlie Anderson", "Raf MacMillan"],
  "England U19": ["Farhan Ahmed", "Eddie Jack", "Tazeem Ali", "Sebastian Morgan", "Luc Benkenstein"],
  "South Africa U19": ["Kwena Maphaka", "Tristan Luus", "Riley Norton", "Ntando Zuma", "Juan James"],
  "Mumbai Indians Women": ["Shabnim Ismail", "Nat Sciver-Brunt", "Amelia Kerr", "Saika Ishaque", "Pooja Vastrakar"],
  "RCB Women": ["Renuka Singh", "Ellyse Perry", "Sophie Molineux", "Shreyanka Patil", "Georgia Wareham"]
};

const MATCH_CATALOG = [
  {
    id: "demo",
    category: "t20",
    division: "mens",
    homeTeam: "India",
    awayTeam: "Australia",
    format: "T20I · Live Sim",
    series: "Border-Gavaskar T20 Series",
    venue: "Melbourne Cricket Ground, Australia",
    oversPerInnings: Number(process.env.OVERS_PER_INNINGS || 6)
  },
  {
    id: "csk-vs-mi",
    category: "ipl",
    division: "mens",
    homeTeam: "Chennai Super Kings",
    awayTeam: "Mumbai Indians",
    format: "IPL · Live Sim",
    series: "Indian Premier League",
    venue: "M. A. Chidambaram Stadium, Chennai",
    oversPerInnings: 20
  },
  {
    id: "rcb-vs-kkr",
    category: "ipl",
    division: "mens",
    homeTeam: "Royal Challengers",
    awayTeam: "Kolkata Knight Riders",
    format: "IPL · Live Sim",
    series: "Indian Premier League",
    venue: "M. Chinnaswamy Stadium, Bengaluru",
    oversPerInnings: 20
  },
  {
    id: "ind-u19-vs-aus-u19",
    category: "u19",
    division: "u19",
    homeTeam: "India U19",
    awayTeam: "Australia U19",
    format: "U19 ODI · Live Sim",
    series: "ICC Under-19 World Cup",
    venue: "Willowmoore Park, Benoni",
    oversPerInnings: 50
  },
  {
    id: "eng-u19-vs-sa-u19",
    category: "u19",
    division: "u19",
    homeTeam: "England U19",
    awayTeam: "South Africa U19",
    format: "U19 T20 · Live Sim",
    series: "Under-19 Tri-Series",
    venue: "Newlands, Cape Town",
    oversPerInnings: 20
  },
  {
    id: "indw-vs-ausw",
    category: "t20",
    division: "womens",
    homeTeam: "India Women",
    awayTeam: "Australia Women",
    format: "WT20I · Live Sim",
    series: "Women's Champions T20 Series",
    venue: "Wankhede Stadium, Mumbai",
    oversPerInnings: 20
  },
  {
    id: "miw-vs-rcbw",
    category: "ipl",
    division: "womens",
    homeTeam: "Mumbai Indians Women",
    awayTeam: "RCB Women",
    format: "WPL · Live Sim",
    series: "Women's Premier League",
    venue: "Brabourne Stadium, Mumbai",
    oversPerInnings: 20
  },
  {
    id: "eng-vs-sa",
    category: "odi",
    division: "mens",
    homeTeam: "England",
    awayTeam: "South Africa",
    format: "ODI · Live Sim",
    series: "England vs South Africa ODI Series",
    venue: "Lord's Cricket Ground, London",
    oversPerInnings: 50
  },
  {
    id: "ban-vs-afg",
    category: "odi",
    division: "mens",
    homeTeam: "Bangladesh",
    awayTeam: "Afghanistan",
    format: "ODI · Live Sim",
    series: "Asia Rising ODI Cup",
    venue: "Shere Bangla Stadium, Dhaka",
    oversPerInnings: 50
  },
  {
    id: "pak-vs-nz",
    category: "t20",
    division: "mens",
    homeTeam: "Pakistan",
    awayTeam: "New Zealand",
    format: "T20I · Live Sim",
    series: "Trans-Continental T20 Cup",
    venue: "Gaddafi Stadium, Lahore",
    oversPerInnings: 20
  },
  {
    id: "wi-vs-sl",
    category: "t20",
    division: "mens",
    homeTeam: "West Indies",
    awayTeam: "Sri Lanka",
    format: "T20I · Live Sim",
    series: "Caribbean T20 Challenge",
    venue: "Kensington Oval, Barbados",
    oversPerInnings: 20
  },
  {
    id: "ind-vs-eng-test",
    category: "test",
    division: "mens",
    homeTeam: "India",
    awayTeam: "England",
    format: "TEST · Live Sim",
    series: "World Test Championship",
    venue: "Narendra Modi Stadium, Ahmedabad",
    oversPerInnings: 90
  },
  {
    id: "aus-vs-sa-test",
    category: "test",
    division: "mens",
    homeTeam: "Australia",
    awayTeam: "South Africa",
    format: "TEST · Live Sim",
    series: "World Test Championship",
    venue: "Sydney Cricket Ground, Sydney",
    oversPerInnings: 90
  }
];

function createMatch(spec) {
  const battingXI = TEAMS[spec.homeTeam] || TEAMS.India;
  const bowlingAttack = BOWLERS[spec.awayTeam] || BOWLERS.Australia;
  return {
    id: spec.id,
    category: spec.category || "t20",
    division: spec.division || "mens",
    name: `${spec.homeTeam} vs ${spec.awayTeam}`,
    homeTeam: spec.homeTeam,
    awayTeam: spec.awayTeam,
    format: spec.format,
    series: spec.series || "",
    venue: spec.venue || "International Stadium",
    status: "live",
    cycle: 1,
    innings: 1,
    oversPerInnings: spec.oversPerInnings || 6,
    battingTeam: spec.homeTeam,
    bowlingTeam: spec.awayTeam,
    target: null,
    currentOver: 1,
    ballsInCurrentOver: 0,
    lastSeq: 0,
    nextBatsmanIndex: 2,
    striker: battingXI[0],
    nonStriker: battingXI[1],
    currentBowler: bowlingAttack[0],
    result: null,
    lastInningsSummary: null,
    inningsSummaries: [],
    balls: [],
    predictions: [],
    chat: [],
    chatLimits: {}
  };
}

function createDemoMatch() {
  return createMatch(MATCH_CATALOG[0]);
}

function createInitialState() {
  const matches = {};
  for (const spec of MATCH_CATALOG) {
    matches[spec.id] = createMatch(spec);
  }
  return {
    users: [],
    matches
  };
}

function normalizeMatch(match, spec) {
  const fresh = spec ? createMatch(spec) : createDemoMatch();
  const merged = { ...fresh, ...match };
  merged.category = merged.category || spec?.category || "t20";
  merged.division = merged.division || spec?.division || "mens";
  merged.homeTeam = merged.homeTeam || spec?.homeTeam || "India";
  merged.awayTeam = merged.awayTeam || spec?.awayTeam || "Australia";
  merged.venue = merged.venue || spec?.venue || "International Stadium";
  merged.series = merged.series || spec?.series || "";
  merged.balls = Array.isArray(match.balls) ? match.balls : [];
  merged.predictions = Array.isArray(match.predictions) ? match.predictions : [];
  merged.chat = Array.isArray(match.chat) ? match.chat : [];
  merged.inningsSummaries = Array.isArray(match.inningsSummaries)
    ? match.inningsSummaries
    : [];
  merged.chatLimits = match.chatLimits && typeof match.chatLimits === "object"
    ? match.chatLimits
    : {};
  const maxBallSeq = merged.balls.length
    ? merged.balls[merged.balls.length - 1].seq
    : 0;
  merged.lastSeq = Math.max(Number(merged.lastSeq || 0), maxBallSeq);
  return merged;
}

class Store {
  constructor(filePath = config.dataFile) {
    this.filePath = filePath;
    this.state = createInitialState();
    this.saveTimer = null;
    this.writing = false;
    this.dirty = false;
  }

  load() {
    const catalogById = new Map(MATCH_CATALOG.map((s) => [s.id, s]));
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
        this.state = {
          users: Array.isArray(parsed.users) ? parsed.users : [],
          matches: {}
        };
        if (parsed.matches && typeof parsed.matches === "object") {
          for (const [id, match] of Object.entries(parsed.matches)) {
            this.state.matches[id] = normalizeMatch({ ...match, id }, catalogById.get(id));
          }
        }
      }
    } catch (error) {
      console.error("Failed to load state, starting fresh:", error.message);
      this.state = createInitialState();
    }

    // Ensure every match in the worldwide catalog exists
    for (const spec of MATCH_CATALOG) {
      if (!this.state.matches[spec.id]) {
        this.state.matches[spec.id] = createMatch(spec);
      }
    }
  }

  trimMatch(match) {
    if (match.balls.length > config.maxStoredBalls) {
      match.balls = match.balls.slice(-config.maxStoredBalls);
    }
    if (match.chat.length > config.maxStoredChat) {
      match.chat = match.chat.slice(-config.maxStoredChat);
    }
    if (match.inningsSummaries.length > 10) {
      match.inningsSummaries = match.inningsSummaries.slice(-10);
    }
  }

  scheduleSave() {
    this.dirty = true;
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flush().catch((err) => {
        console.error("Async save failed:", err.message);
      });
    }, 150);
    if (typeof this.saveTimer.unref === "function") {
      this.saveTimer.unref();
    }
  }

  async flush() {
    if (this.writing || !this.dirty) return;
    this.writing = true;
    this.dirty = false;
    try {
      for (const match of Object.values(this.state.matches)) {
        this.trimMatch(match);
      }
      const tempPath = `${this.filePath}.tmp`;
      const serialized = JSON.stringify(this.state);
      await fsp.writeFile(tempPath, serialized, "utf8");
      await fsp.rename(tempPath, this.filePath);
    } finally {
      this.writing = false;
      if (this.dirty) {
        this.scheduleSave();
      }
    }
  }

  async flushSync() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    for (const match of Object.values(this.state.matches)) {
      this.trimMatch(match);
    }
    const tempPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(this.state), "utf8");
    fs.renameSync(tempPath, this.filePath);
    this.dirty = false;
  }

  getMatch(id) {
    return this.state.matches[id] || null;
  }

  listMatches() {
    return Object.values(this.state.matches);
  }

  findUserByEmail(email) {
    const target = String(email || "").trim().toLowerCase();
    return this.state.users.find((u) => u.email === target) || null;
  }

  findUserById(id) {
    return this.state.users.find((u) => u.id === id) || null;
  }

  addUser(user) {
    this.state.users.push(user);
    this.dirty = true;
    this.flush().catch((err) => {
      console.error("Failed to persist new user:", err.message);
    });
    return user;
  }
}

module.exports = {
  Store,
  TEAMS,
  BOWLERS,
  MATCH_CATALOG,
  createMatch,
  createDemoMatch
};
