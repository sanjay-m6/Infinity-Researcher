// ============================================================================
// Complete 2026 Research Publishing Directory & Infrastructure Reference Data
// Canonical official URLs only (zero tracking query params) and zero fabricated metrics.
// ============================================================================

export type DirectorySiteCategory =
  | "national_india"
  | "international_publisher"
  | "cs_ai_journal"
  | "conference"
  | "repository"
  | "finder"
  | "verification"
  | "ieee"
  | "onos";

export interface DirectorySiteEntry {
  id: string;
  name: string;
  category: DirectorySiteCategory;
  scope: string;
  publicationOptions: string;
  routeBadges: string[];
  url: string;
  searchQuery?: string;
  highlightNote?: string;
  apcNote?: string;
  countryCode?: string;
}

export interface PublicationModelRow {
  id: string;
  model: string;
  authorPays: string;
  readerPays: string;
  accessType: string;
  notes: string;
}

export interface MetricDefinitionItem {
  id: string;
  term: string;
  category: "Quartile" | "Citation Metric" | "Identifier & Operational";
  summary: string;
  caution: string;
}

export interface IndiaStrategyRow {
  id: string;
  priority: string;
  scenario: string;
  recommendedPath: string;
  expectedAuthorCost: string;
  notes: string;
}

export interface PublishingStepItem {
  stepNumber: number;
  title: string;
  summary: string;
  deliverables: string[];
}

export interface PeerReviewStatusRow {
  status: string;
  meaning: string;
  authorAction: string;
}

export interface ChecklistGuideItem {
  id: string;
  category: string;
  title: string;
  detail: string;
}

export interface PredatoryRedFlagItem {
  id: string;
  title: string;
  detail: string;
  verifyAction: string;
}

// ----------------------------------------------------------------------------
// 1. Publication Models (7 rows)
// ----------------------------------------------------------------------------
export const PUBLICATION_MODELS: PublicationModelRow[] = [
  {
    id: "traditional_subscription",
    model: "Traditional Subscription",
    authorPays: "No mandatory APC ($0; check overlength/color fees)",
    readerPays: "Yes (institutional or personal subscription)",
    accessType: "Paywalled for readers",
    notes: "Publisher recovers costs from library subscriptions; check Green OA embargo rules.",
  },
  {
    id: "gold_oa",
    model: "Gold Open Access (Gold OA)",
    authorPays: "Yes (Article Processing Charge unless waived/covered)",
    readerPays: "No (free immediately to read)",
    accessType: "Immediate Open Access (CC license)",
    notes: "Always confirm whether institutional agreements or waivers cover the APC before submitting.",
  },
  {
    id: "diamond_oa",
    model: "Diamond Open Access (Diamond OA)",
    authorPays: "No ($0 APC and $0 submission fee)",
    readerPays: "No (free immediately to read)",
    accessType: "Immediate Open Access",
    notes: "Funded by academies, universities, societies, or public grants (e.g., JMLR, TMLR, CSIR-NIScPR).",
  },
  {
    id: "hybrid_traditional",
    model: "Hybrid — Traditional Track",
    authorPays: "No mandatory APC ($0)",
    readerPays: "Yes (paywalled unless institution subscribes)",
    accessType: "Subscription article inside a hybrid journal",
    notes: "Available at most IEEE, Elsevier, Springer, and Wiley hybrid journals when authors decline paid OA.",
  },
  {
    id: "hybrid_oa",
    model: "Hybrid — Open Access Track",
    authorPays: "Yes (usually higher OA APC)",
    readerPays: "No (article made free to read)",
    accessType: "Open Access article inside a subscription journal",
    notes: "Choose only when funded by a grant, transformative Read-and-Publish deal, or approved waiver.",
  },
  {
    id: "green_oa",
    model: "Green Open Access (Self-Archiving)",
    authorPays: "No ($0)",
    readerPays: "No (repository copy is free)",
    accessType: "Author Accepted Manuscript (AAM) in repository",
    notes: "Subject to publisher embargo and version rules; verify via Open Policy Finder / Sherpa or publisher policy.",
  },
  {
    id: "preprint_repository",
    model: "Preprint Repository",
    authorPays: "No ($0)",
    readerPays: "No (free to read)",
    accessType: "Non-peer-reviewed public manuscript timestamp",
    notes: "Establishes priority rapidly (arXiv, bioRxiv, SSRN, Zenodo); verify target journal preprint policy first.",
  },
];

// ----------------------------------------------------------------------------
// 2. International Publishers & Platforms (20 sites)
// ----------------------------------------------------------------------------
export const INTERNATIONAL_PUBLISHERS: DirectorySiteEntry[] = [
  {
    id: "pub_ieee",
    name: "IEEE (IEEE Xplore & Author Center)",
    category: "international_publisher",
    scope: "Electrical engineering, CS, AI, communications, robotics, signal processing",
    publicationOptions: "Hybrid Transactions ($0 subscription track or OA APC), Gold OA (IEEE Access), Conferences",
    routeBadges: ["Hybrid", "Gold OA", "Conferences"],
    url: "https://www.ieee.org/",
    searchQuery: "IEEE",
  },
  {
    id: "pub_elsevier",
    name: "Elsevier (ScienceDirect)",
    category: "international_publisher",
    scope: "STEM, computer science, medicine, engineering, social sciences",
    publicationOptions: "Hybrid (subscription track $0 or OA APC), Gold OA journals",
    routeBadges: ["Hybrid", "Gold OA"],
    url: "https://www.elsevier.com/",
    searchQuery: "Elsevier",
  },
  {
    id: "pub_springer_nature",
    name: "Springer Nature (SpringerLink & Nature Portfolio)",
    category: "international_publisher",
    scope: "Multidisciplinary science, CS/LNCS, engineering, clinical & life sciences",
    publicationOptions: "Hybrid, Gold OA (e.g., Scientific Reports, BMC), LNCS proceedings",
    routeBadges: ["Hybrid", "Gold OA", "Conferences"],
    url: "https://www.springernature.com/",
    searchQuery: "Springer",
  },
  {
    id: "pub_wiley",
    name: "Wiley Online Library",
    category: "international_publisher",
    scope: "Engineering, physical sciences, health sciences, humanities, societies",
    publicationOptions: "Hybrid subscription ($0 track) and Gold OA journals",
    routeBadges: ["Hybrid", "Gold OA"],
    url: "https://onlinelibrary.wiley.com/",
    searchQuery: "Wiley",
  },
  {
    id: "pub_taylor_francis",
    name: "Taylor & Francis Online",
    category: "international_publisher",
    scope: "Engineering, technology, social sciences, humanities, area studies",
    publicationOptions: "Hybrid (subscription track $0 or OA) and Gold OA journals",
    routeBadges: ["Hybrid", "Gold OA"],
    url: "https://www.tandfonline.com/",
    searchQuery: "Taylor & Francis",
  },
  {
    id: "pub_acm",
    name: "ACM Digital Library",
    category: "international_publisher",
    scope: "Computing, software engineering, systems, HCI, graphics, AI",
    publicationOptions: "Transitioned fully to Open Access on January 1, 2026 (ACM Open institutional coverage or APC/waivers)",
    routeBadges: ["Gold OA", "ACM Open (2026)", "Conferences"],
    url: "https://dl.acm.org/",
    searchQuery: "ACM",
    highlightNote: "ACM transitioned its publications to 100% Open Access effective January 1, 2026; check ACM Open institutional participation or fee waivers.",
  },
  {
    id: "pub_sage",
    name: "SAGE Journals",
    category: "international_publisher",
    scope: "Social sciences, health, engineering, materials, interdisciplinary research",
    publicationOptions: "Hybrid subscription ($0 track) and Gold OA journals",
    routeBadges: ["Hybrid", "Gold OA"],
    url: "https://journals.sagepub.com/",
    searchQuery: "SAGE",
  },
  {
    id: "pub_oxford",
    name: "Oxford Academic (Oxford University Press)",
    category: "international_publisher",
    scope: "Medicine, life sciences, mathematics, CS, law, humanities",
    publicationOptions: "Hybrid subscription ($0 track) and Gold OA society journals",
    routeBadges: ["Hybrid", "Gold OA"],
    url: "https://academic.oup.com/",
    searchQuery: "Oxford University Press",
  },
  {
    id: "pub_cambridge",
    name: "Cambridge University Press (Cambridge Core)",
    category: "international_publisher",
    scope: "Mathematics, physical sciences, social sciences, humanities, AI/robotics",
    publicationOptions: "Hybrid, Gold OA, and Read-and-Publish agreements",
    routeBadges: ["Hybrid", "Gold OA"],
    url: "https://www.cambridge.org/core",
    searchQuery: "Cambridge University Press",
  },
  {
    id: "pub_plos",
    name: "PLOS (Public Library of Science)",
    category: "international_publisher",
    scope: "Multidisciplinary science, biology, medicine, computational biology, climate",
    publicationOptions: "Gold OA (author APC with institutional/global waiver programs)",
    routeBadges: ["Gold OA"],
    url: "https://plos.org/",
    searchQuery: "PLOS",
  },
  {
    id: "pub_mdpi",
    name: "MDPI",
    category: "international_publisher",
    scope: "Sensors, applied sciences, materials, sustainability, biomedical journals",
    publicationOptions: "Gold OA (APC varies by journal; verify indexing & editorial quality)",
    routeBadges: ["Gold OA"],
    url: "https://www.mdpi.com/",
    searchQuery: "MDPI",
  },
  {
    id: "pub_frontiers",
    name: "Frontiers",
    category: "international_publisher",
    scope: "AI, neuroscience, medicine, ecology, computer science, engineering",
    publicationOptions: "Gold OA (APC varies by article type & journal tier)",
    routeBadges: ["Gold OA"],
    url: "https://www.frontiersin.org/",
    searchQuery: "Frontiers",
  },
  {
    id: "pub_iop",
    name: "IOP Publishing (IOPscience)",
    category: "international_publisher",
    scope: "Physics, materials science, quantum computing, instrumentation, ML in physics",
    publicationOptions: "Hybrid subscription ($0 track), Gold OA, and Diamond/society titles",
    routeBadges: ["Hybrid", "Gold OA"],
    url: "https://iopscience.iop.org/",
    searchQuery: "IOP Publishing",
  },
  {
    id: "pub_emerald",
    name: "Emerald Publishing",
    category: "international_publisher",
    scope: "Management, information systems, library science, engineering, education",
    publicationOptions: "Hybrid subscription ($0 track) and Gold OA journals",
    routeBadges: ["Hybrid", "Gold OA"],
    url: "https://www.emerald.com/insight/",
    searchQuery: "Emerald",
  },
  {
    id: "pub_world_scientific",
    name: "World Scientific",
    category: "international_publisher",
    scope: "Physics, mathematics, computer science, engineering, Asian/global research",
    publicationOptions: "Hybrid subscription ($0 track) and Gold OA journals",
    routeBadges: ["Hybrid", "Gold OA"],
    url: "https://www.worldscientific.com/",
    searchQuery: "World Scientific",
  },
  {
    id: "pub_acs",
    name: "ACS Publications (American Chemical Society)",
    category: "international_publisher",
    scope: "Chemistry, chemical engineering, materials, nanoscience, computational chemistry",
    publicationOptions: "Hybrid subscription ($0 track) and Gold OA journals (ACS Au)",
    routeBadges: ["Hybrid", "Gold OA"],
    url: "https://pubs.acs.org/",
    searchQuery: "ACS Publications",
  },
  {
    id: "pub_royal_society",
    name: "Royal Society Publishing",
    category: "international_publisher",
    scope: "Biological sciences, physical sciences, mathematics, engineering, open science",
    publicationOptions: "Hybrid subscription ($0 track) and Gold OA journals (e.g., Royal Society Open Science)",
    routeBadges: ["Hybrid", "Gold OA"],
    url: "https://royalsocietypublishing.org/",
    searchQuery: "Royal Society",
  },
  {
    id: "pub_siam",
    name: "SIAM (Society for Industrial and Applied Mathematics)",
    category: "international_publisher",
    scope: "Applied mathematics, numerical analysis, scientific computing, optimization, data science",
    publicationOptions: "Hybrid subscription ($0 track) and optional OA",
    routeBadges: ["Hybrid", "Subscription"],
    url: "https://epubs.siam.org/",
    searchQuery: "SIAM",
  },
  {
    id: "pub_degruyter_brill",
    name: "De Gruyter Brill",
    category: "international_publisher",
    scope: "Humanities, social sciences, mathematics, engineering, life sciences",
    publicationOptions: "Hybrid subscription ($0 track), Gold OA, and Diamond/Subscribe-to-Open",
    routeBadges: ["Hybrid", "Gold OA"],
    url: "https://www.degruyterbrill.com/",
    searchQuery: "De Gruyter",
  },
  {
    id: "pub_jmlr",
    name: "JMLR (Journal of Machine Learning Research)",
    category: "international_publisher",
    scope: "Machine learning theory, algorithms, statistical learning, open-source ML software",
    publicationOptions: "Diamond OA ($0 APC, $0 submission fee, immediate open access)",
    routeBadges: ["Diamond OA", "Free to Publish"],
    url: "https://jmlr.org/",
    searchQuery: "Journal of Machine Learning Research",
  },
];

// ----------------------------------------------------------------------------
// 3. Indian National Organizations (12) + 5 Verified Free Indian Journals
// ----------------------------------------------------------------------------
export const INDIAN_ORGANIZATIONS_NOTE =
  "Note: The links below open official Indian academy, council, or society homepages. Always inspect the specific journal's author instructions, editorial portal, current indexing status, and fee/waiver policy before submitting.";

export const INDIAN_NATIONAL_ORGANIZATIONS: DirectorySiteEntry[] = [
  {
    id: "in_csir_niscpr",
    name: "CSIR-NIScPR (National Institute of Science Communication and Policy Research)",
    category: "national_india",
    scope: "16+ peer-reviewed Indian science, engineering, biochemistry, and materials journals (NOPR)",
    publicationOptions: "Diamond OA across CSIR-NIScPR NOPR journals (free to read and publish)",
    routeBadges: ["Diamond OA", "India (National)"],
    url: "https://or.niscpr.res.in/",
    searchQuery: "CSIR-NIScPR",
    countryCode: "IN",
  },
  {
    id: "in_ias",
    name: "Indian Academy of Sciences (IAS, Bengaluru)",
    category: "national_india",
    scope: "Pramana, Sādhanā, Journal of Biosciences, Journal of Chemical Sciences, Resonance, and more",
    publicationOptions: "Academy journals co-published with Springer (traditional $0 track; check specific title)",
    routeBadges: ["Academy Portal", "India (National)"],
    url: "https://www.ias.ac.in/",
    searchQuery: "Indian Academy of Sciences",
    countryCode: "IN",
  },
  {
    id: "in_insa",
    name: "INSA (Indian National Science Academy)",
    category: "national_india",
    scope: "Proceedings of INSA, Indian Journal of Pure and Applied Mathematics, History of Science",
    publicationOptions: "Academy-backed journals (Proceedings of INSA is Diamond OA / $0 fee)",
    routeBadges: ["Diamond OA", "India (National)"],
    url: "https://insaindia.res.in/",
    searchQuery: "Proceedings of the Indian National Science Academy",
    countryCode: "IN",
  },
  {
    id: "in_icmr_ijmr",
    name: "ICMR / IJMR (Indian Council of Medical Research)",
    category: "national_india",
    scope: "Biomedical, clinical, epidemiology, public health, and translational medical research",
    publicationOptions: "Indian Journal of Medical Research (IJMR) — Diamond OA ($0 APC)",
    routeBadges: ["Diamond OA", "India (National)"],
    url: "https://ijmr.org.in/",
    searchQuery: "Indian Journal of Medical Research",
    countryCode: "IN",
  },
  {
    id: "in_icar",
    name: "ICAR ePubs (Indian Council of Agricultural Research)",
    category: "national_india",
    scope: "Agricultural sciences, animal sciences, horticulture, fisheries, soil & crop engineering",
    publicationOptions: "Open access institutional journals (verify per-journal submission policy)",
    routeBadges: ["Open Access", "India (National)"],
    url: "https://epubs.icar.org.in/",
    searchQuery: "Indian Journal of Agricultural Sciences",
    countryCode: "IN",
  },
  {
    id: "in_isi",
    name: "ISI (Indian Statistical Institute — Sankhyā)",
    category: "national_india",
    scope: "Theoretical and applied statistics, probability, econometrics, data science",
    publicationOptions: "Sankhyā Series A & B (co-published with Springer; traditional $0 track)",
    routeBadges: ["Hybrid / Society", "India (National)"],
    url: "https://www.isical.ac.in/",
    searchQuery: "Sankhya",
    countryCode: "IN",
  },
  {
    id: "in_iei",
    name: "Institution of Engineers (India) — IEI",
    category: "national_india",
    scope: "IEI Series A–E journals across civil, mechanical, electrical, electronics, CS, materials",
    publicationOptions: "Society-backed Springer series (traditional subscription track $0 mandatory APC)",
    routeBadges: ["Hybrid / Society", "India (National)"],
    url: "https://www.ieindia.org/",
    searchQuery: "Institution of Engineers India",
    countryCode: "IN",
  },
  {
    id: "in_csi",
    name: "Computer Society of India (CSI)",
    category: "national_india",
    scope: "CSI Transactions on ICT, computing, cybersecurity, software engineering, digital governance",
    publicationOptions: "Society publications & conferences (verify specific issue/Springer track policy)",
    routeBadges: ["Society", "India (National)"],
    url: "https://www.csi-india.org/",
    searchQuery: "CSI Transactions on ICT",
    countryCode: "IN",
  },
  {
    id: "in_ims",
    name: "Indian Mathematical Society (IMS)",
    category: "national_india",
    scope: "Pure and applied mathematics, algebra, analysis, topology, number theory",
    publicationOptions: "Journal of the Indian Mathematical Society & Mathematics Student",
    routeBadges: ["Society", "India (National)"],
    url: "https://www.indianmathsociety.org.in/",
    searchQuery: "Indian Mathematical Society",
    countryCode: "IN",
  },
  {
    id: "in_ics",
    name: "Indian Chemical Society (ICS)",
    category: "national_india",
    scope: "Organic, inorganic, physical, analytical, and industrial chemistry",
    publicationOptions: "Journal of the Indian Chemical Society (verify publisher OA/subscription options)",
    routeBadges: ["Society", "India (National)"],
    url: "https://www.indianchemicalsociety.com/",
    searchQuery: "Journal of the Indian Chemical Society",
    countryCode: "IN",
  },
  {
    id: "in_current_science",
    name: "Current Science Association",
    category: "national_india",
    scope: "Multidisciplinary Indian science, policy commentary, research articles, reviews",
    publicationOptions: "Open access Indian multidisciplinary journal (check current submission policy)",
    routeBadges: ["Open Access", "India (National)"],
    url: "https://www.currentscience.ac.in/",
    searchQuery: "Current Science",
    countryCode: "IN",
  },
  {
    id: "in_epw",
    name: "Economic and Political Weekly (EPW)",
    category: "national_india",
    scope: "Economics, public policy, sociology, political science, development studies",
    publicationOptions: "Peer-reviewed special articles & commentary (check editorial submission rules)",
    routeBadges: ["Subscription / Print", "India (National)"],
    url: "https://www.epw.in/",
    searchQuery: "Economic and Political Weekly",
    countryCode: "IN",
  },
];

export const FREE_INDIAN_JOURNALS: DirectorySiteEntry[] = [
  {
    id: "free_in_ijems",
    name: "IJEMS — Indian Journal of Engineering and Materials Sciences",
    category: "national_india",
    scope: "Mechanical, civil, chemical, aerospace, electronics, and materials engineering",
    publicationOptions: "Diamond OA via CSIR-NIScPR NOPR ($0 APC, free to read & publish)",
    routeBadges: ["Diamond OA", "Free to Publish", "India (National)"],
    url: "https://or.niscpr.res.in/",
    searchQuery: "Indian Journal of Engineering and Materials Sciences",
    apcNote: "$0 mandatory APC",
    countryCode: "IN",
  },
  {
    id: "free_in_ijbb",
    name: "IJBB — Indian Journal of Biochemistry and Biophysics",
    category: "national_india",
    scope: "Biochemistry, biophysics, molecular biology, bioinformatics, structural biology",
    publicationOptions: "Diamond OA via CSIR-NIScPR NOPR ($0 APC, free to read & publish)",
    routeBadges: ["Diamond OA", "Free to Publish", "India (National)"],
    url: "https://or.niscpr.res.in/",
    searchQuery: "Indian Journal of Biochemistry and Biophysics",
    apcNote: "$0 mandatory APC",
    countryCode: "IN",
  },
  {
    id: "free_in_ijmr",
    name: "IJMR — Indian Journal of Medical Research",
    category: "national_india",
    scope: "Clinical medicine, epidemiology, infectious disease, public health, biomedical research",
    publicationOptions: "Diamond OA via ICMR ($0 APC, free to read & publish)",
    routeBadges: ["Diamond OA", "Free to Publish", "India (National)"],
    url: "https://ijmr.org.in/",
    searchQuery: "Indian Journal of Medical Research",
    apcNote: "$0 mandatory APC",
    countryCode: "IN",
  },
  {
    id: "free_in_insa_proc",
    name: "Proceedings of INSA (Indian National Science Academy)",
    category: "national_india",
    scope: "Physical sciences, biological sciences, engineering, earth & interdisciplinary sciences",
    publicationOptions: "Diamond OA ($0 APC under INSA academy policy)",
    routeBadges: ["Diamond OA", "Free to Publish", "India (National)"],
    url: "https://insaindia.res.in/journals/",
    searchQuery: "Proceedings of the Indian National Science Academy",
    apcNote: "$0 mandatory APC",
    countryCode: "IN",
  },
  {
    id: "free_in_ijeb",
    name: "IJEB — Indian Journal of Experimental Biology",
    category: "national_india",
    scope: "Experimental biology, pharmacology, toxicology, physiology, biotechnology",
    publicationOptions: "Diamond OA via CSIR-NIScPR NOPR ($0 APC, free to read & publish)",
    routeBadges: ["Diamond OA", "Free to Publish", "India (National)"],
    url: "https://or.niscpr.res.in/",
    searchQuery: "Indian Journal of Experimental Biology",
    apcNote: "$0 mandatory APC",
    countryCode: "IN",
  },
];

// ----------------------------------------------------------------------------
// 4. CS, AI & Multidisciplinary Core Journals (20 titles)
// ----------------------------------------------------------------------------
export const CS_AI_CORE_JOURNALS: DirectorySiteEntry[] = [
  {
    id: "cs_jmlr",
    name: "Journal of Machine Learning Research (JMLR)",
    category: "cs_ai_journal",
    scope: "Machine learning theory, optimization, statistical learning, deep learning",
    publicationOptions: "Diamond OA ($0 APC, $0 submission fee, open access)",
    routeBadges: ["Diamond OA", "Free to Publish"],
    url: "https://jmlr.org/",
    searchQuery: "Journal of Machine Learning Research",
    apcNote: "$0 APC",
  },
  {
    id: "cs_tmlr",
    name: "Transactions on Machine Learning Research (TMLR)",
    category: "cs_ai_journal",
    scope: "Machine learning systems, empirical studies, theory, reproducibility (OpenReview)",
    publicationOptions: "Diamond OA ($0 APC, continuous rolling review)",
    routeBadges: ["Diamond OA", "Free to Publish"],
    url: "https://jmlr.org/tmlr/",
    searchQuery: "Transactions on Machine Learning Research",
    apcNote: "$0 APC",
  },
  {
    id: "cs_ieee_access",
    name: "IEEE Access",
    category: "cs_ai_journal",
    scope: "Multidisciplinary IEEE engineering, CS, AI, communications, applied electronics",
    publicationOptions: "Gold OA ($2,160 USD APC policy; verify current discounts/waivers)",
    routeBadges: ["Gold OA", "IEEE"],
    url: "https://ieeeaccess.ieee.org/",
    searchQuery: "IEEE Access",
    apcNote: "$2,160 USD APC",
    highlightNote: "Verify current IEEE APC schedule and any applicable discounts at open.ieee.org before submitting.",
  },
  {
    id: "cs_ieee_tai",
    name: "IEEE Transactions on Artificial Intelligence",
    category: "cs_ai_journal",
    scope: "AI foundations, reasoning, autonomous systems, generative & trustworthy AI",
    publicationOptions: "Hybrid ($0 traditional subscription track; optional OA APC)",
    routeBadges: ["Hybrid", "IEEE", "Free Subscription Track"],
    url: "https://ieeexplore.ieee.org/",
    searchQuery: "IEEE Transactions on Artificial Intelligence",
  },
  {
    id: "cs_ieee_tnnls",
    name: "IEEE Transactions on Neural Networks and Learning Systems",
    category: "cs_ai_journal",
    scope: "Neural architectures, deep learning, reinforcement learning, adaptive systems",
    publicationOptions: "Hybrid ($0 traditional subscription track; optional OA APC)",
    routeBadges: ["Hybrid", "IEEE", "Free Subscription Track"],
    url: "https://ieeexplore.ieee.org/",
    searchQuery: "IEEE Transactions on Neural Networks and Learning Systems",
  },
  {
    id: "cs_ieee_tc",
    name: "IEEE Transactions on Computers",
    category: "cs_ai_journal",
    scope: "Computer architecture, parallel/distributed computing, hardware/software systems",
    publicationOptions: "Hybrid ($0 traditional subscription track; optional OA APC)",
    routeBadges: ["Hybrid", "IEEE", "Free Subscription Track"],
    url: "https://ieeexplore.ieee.org/",
    searchQuery: "IEEE Transactions on Computers",
  },
  {
    id: "cs_ieee_tse",
    name: "IEEE Transactions on Software Engineering",
    category: "cs_ai_journal",
    scope: "Software architecture, testing, verification, empirical software engineering",
    publicationOptions: "Hybrid ($0 traditional subscription track; optional OA APC)",
    routeBadges: ["Hybrid", "IEEE", "Free Subscription Track"],
    url: "https://ieeexplore.ieee.org/",
    searchQuery: "IEEE Transactions on Software Engineering",
  },
  {
    id: "cs_ieee_tcyb",
    name: "IEEE Transactions on Cybernetics",
    category: "cs_ai_journal",
    scope: "Cybernetics, intelligent control, computational intelligence, multi-agent systems",
    publicationOptions: "Hybrid ($0 traditional subscription track; optional OA APC)",
    routeBadges: ["Hybrid", "IEEE", "Free Subscription Track"],
    url: "https://ieeexplore.ieee.org/",
    searchQuery: "IEEE Transactions on Cybernetics",
  },
  {
    id: "cs_eswa",
    name: "Expert Systems with Applications (Elsevier)",
    category: "cs_ai_journal",
    scope: "Applied AI, expert & intelligent decision systems, industrial ML applications",
    publicationOptions: "Hybrid ($0 traditional subscription track; optional OA APC)",
    routeBadges: ["Hybrid", "Elsevier"],
    url: "https://www.sciencedirect.com/journal/expert-systems-with-applications",
    searchQuery: "Expert Systems with Applications",
  },
  {
    id: "cs_kbs",
    name: "Knowledge-Based Systems (Elsevier)",
    category: "cs_ai_journal",
    scope: "Knowledge engineering, graph learning, reasoning, recommender & decision systems",
    publicationOptions: "Hybrid ($0 traditional subscription track; optional OA APC)",
    routeBadges: ["Hybrid", "Elsevier"],
    url: "https://www.sciencedirect.com/journal/knowledge-based-systems",
    searchQuery: "Knowledge-Based Systems",
  },
  {
    id: "cs_neurocomputing",
    name: "Neurocomputing (Elsevier)",
    category: "cs_ai_journal",
    scope: "Neural networks, deep representations, signal & visual processing, neuromorphic models",
    publicationOptions: "Hybrid ($0 traditional subscription track; optional OA APC)",
    routeBadges: ["Hybrid", "Elsevier"],
    url: "https://www.sciencedirect.com/journal/neurocomputing",
    searchQuery: "Neurocomputing",
  },
  {
    id: "cs_pattern_recog",
    name: "Pattern Recognition (Elsevier)",
    category: "cs_ai_journal",
    scope: "Computer vision, statistical/structural pattern recognition, biometric & image analysis",
    publicationOptions: "Hybrid ($0 traditional subscription track; optional OA APC)",
    routeBadges: ["Hybrid", "Elsevier"],
    url: "https://www.sciencedirect.com/journal/pattern-recognition",
    searchQuery: "Pattern Recognition",
  },
  {
    id: "cs_asoc",
    name: "Applied Soft Computing (Elsevier)",
    category: "cs_ai_journal",
    scope: "Fuzzy logic, evolutionary algorithms, metaheuristics, hybrid soft computing",
    publicationOptions: "Hybrid ($0 traditional subscription track; optional OA APC)",
    routeBadges: ["Hybrid", "Elsevier"],
    url: "https://www.sciencedirect.com/journal/applied-soft-computing",
    searchQuery: "Applied Soft Computing",
  },
  {
    id: "cs_info_sciences",
    name: "Information Sciences (Elsevier)",
    category: "cs_ai_journal",
    scope: "Information theory, data mining, computational intelligence, secure systems",
    publicationOptions: "Hybrid ($0 traditional subscription track; optional OA APC)",
    routeBadges: ["Hybrid", "Elsevier"],
    url: "https://www.sciencedirect.com/journal/information-sciences",
    searchQuery: "Information Sciences",
  },
  {
    id: "cs_aij",
    name: "Artificial Intelligence (Elsevier)",
    category: "cs_ai_journal",
    scope: "Foundational AI research, knowledge representation, planning, search, multi-agent AI",
    publicationOptions: "Hybrid / Subscription-supported; verify track & optional OA terms on ScienceDirect",
    routeBadges: ["Hybrid", "Elsevier"],
    url: "https://www.sciencedirect.com/journal/artificial-intelligence",
    searchQuery: "Artificial Intelligence",
  },
  {
    id: "cs_srep",
    name: "Scientific Reports (Springer Nature)",
    category: "cs_ai_journal",
    scope: "Multidisciplinary natural sciences, clinical & applied computational studies",
    publicationOptions: "Gold OA (author APC applies; check institutional/waiver eligibility)",
    routeBadges: ["Gold OA", "Multidisciplinary"],
    url: "https://www.nature.com/srep/",
    searchQuery: "Scientific Reports",
  },
  {
    id: "cs_plos_one",
    name: "PLOS ONE",
    category: "cs_ai_journal",
    scope: "Multidisciplinary science, engineering, healthcare, reproducibility-focused studies",
    publicationOptions: "Gold OA (author APC applies; PLOS Global Equity & fee waivers available)",
    routeBadges: ["Gold OA", "Multidisciplinary"],
    url: "https://journals.plos.org/plosone/",
    searchQuery: "PLOS ONE",
  },
  {
    id: "cs_sensors",
    name: "Sensors (MDPI)",
    category: "cs_ai_journal",
    scope: "IoT, sensor networks, embedded systems, biomedical sensing, edge AI",
    publicationOptions: "Gold OA (author APC applies; verify current indexing status)",
    routeBadges: ["Gold OA"],
    url: "https://www.mdpi.com/journal/sensors",
    searchQuery: "Sensors",
  },
  {
    id: "cs_applsci",
    name: "Applied Sciences (MDPI)",
    category: "cs_ai_journal",
    scope: "Applied physics, engineering, computing, AI applications, materials",
    publicationOptions: "Gold OA (author APC applies; verify current indexing status)",
    routeBadges: ["Gold OA", "Multidisciplinary"],
    url: "https://www.mdpi.com/journal/applsci",
    searchQuery: "Applied Sciences",
  },
  {
    id: "cs_sadhana",
    name: "Sādhanā (Indian Academy of Sciences / Springer)",
    category: "cs_ai_journal",
    scope: "Indian Academy of Sciences journal for engineering, CS, systems, and applied mechanics",
    publicationOptions: "Hybrid ($0 traditional subscription track; check Springer/IAS OA options)",
    routeBadges: ["Hybrid", "India (National)", "Free Subscription Track"],
    url: "https://link.springer.com/journal/12046",
    searchQuery: "Sadhana",
    countryCode: "IN",
  },
];

// ----------------------------------------------------------------------------
// 5. Conference Platforms (11)
// ----------------------------------------------------------------------------
export const CONFERENCE_PLATFORMS: DirectorySiteEntry[] = [
  {
    id: "conf_ieee",
    name: "IEEE Conferences",
    category: "conference",
    scope: "Flagship & regional engineering, CS, AI, and signal processing conferences",
    publicationOptions: "Proceedings via IEEE Xplore (registration required; check CFP & PDF eXpress)",
    routeBadges: ["Conferences", "IEEE"],
    url: "https://www.ieee.org/conferences/",
    searchQuery: "IEEE",
  },
  {
    id: "conf_acm",
    name: "ACM Conferences",
    category: "conference",
    scope: "SIGKDD, SIGMOD, CHI, SIGCOMM, SIGPLAN, and computing research conferences",
    publicationOptions: "ACM Digital Library proceedings (ACM Open 2026 OA transition applies)",
    routeBadges: ["Conferences", "ACM Open (2026)"],
    url: "https://www.acm.org/conferences",
    searchQuery: "ACM",
  },
  {
    id: "conf_springer",
    name: "Springer Conference Proceedings (LNCS / CCIS)",
    category: "conference",
    scope: "Lecture Notes in Computer Science (LNCS), LNAI, and CCIS proceedings",
    publicationOptions: "Conference proceedings via SpringerLink (registration & CFP fee apply)",
    routeBadges: ["Conferences", "LNCS"],
    url: "https://www.springer.com/gp/computer-science/lncs",
    searchQuery: "LNCS",
  },
  {
    id: "conf_neurips",
    name: "NeurIPS (Neural Information Processing Systems)",
    category: "conference",
    scope: "Premier ML, AI, optimization, foundation models, and computational neuroscience",
    publicationOptions: "Open access proceedings (no APC; conference registration & grants available)",
    routeBadges: ["Conferences", "Diamond OA"],
    url: "https://neurips.cc/",
    searchQuery: "NeurIPS",
  },
  {
    id: "conf_icml",
    name: "ICML (International Conference on Machine Learning)",
    category: "conference",
    scope: "Machine learning theory, deep learning, RL, probabilistic models (PMLR)",
    publicationOptions: "Open access PMLR proceedings (no APC; registration & financial aid available)",
    routeBadges: ["Conferences", "Diamond OA"],
    url: "https://icml.cc/",
    searchQuery: "ICML",
  },
  {
    id: "conf_iclr",
    name: "ICLR (International Conference on Learning Representations)",
    category: "conference",
    scope: "Deep representation learning, generative AI, optimization, OpenReview peer review",
    publicationOptions: "Open access proceedings (no APC; OpenReview open peer review)",
    routeBadges: ["Conferences", "Diamond OA"],
    url: "https://iclr.cc/",
    searchQuery: "ICLR",
  },
  {
    id: "conf_cvpr",
    name: "CVPR (IEEE/CVF Conference on Computer Vision & Pattern Recognition)",
    category: "conference",
    scope: "Computer vision, multimodal perception, 3D vision, video & pattern recognition",
    publicationOptions: "CVF Open Access & IEEE Xplore (conference registration applies)",
    routeBadges: ["Conferences", "Open Access Proceedings"],
    url: "https://cvpr.thecvf.com/",
    searchQuery: "CVPR",
  },
  {
    id: "conf_aaai",
    name: "AAAI Conference on Artificial Intelligence",
    category: "conference",
    scope: "General AI, planning, NLP, knowledge representation, multi-agent systems",
    publicationOptions: "AAAI Open Access Digital Library (conference registration applies)",
    routeBadges: ["Conferences"],
    url: "https://aaai.org/conference/aaai/",
    searchQuery: "AAAI",
  },
  {
    id: "conf_acl",
    name: "ACL (Association for Computational Linguistics / ARR)",
    category: "conference",
    scope: "NLP, computational linguistics, LLMs, dialogue, machine translation (ACL Anthology)",
    publicationOptions: "Open access ACL Anthology (ARR rolling review; registration applies)",
    routeBadges: ["Conferences", "Diamond OA"],
    url: "https://www.aclweb.org/portal/",
    searchQuery: "ACL",
  },
  {
    id: "conf_wikicfp",
    name: "WikiCFP (Call for Papers Aggregator)",
    category: "conference",
    scope: "Global call-for-papers directory across CS, engineering, and science workshops",
    publicationOptions: "CFP discovery only — always cross-verify listed conferences in IEEE/ACM/DBLP",
    routeBadges: ["CFP Directory"],
    url: "http://www.wikicfp.com/cfp/",
    searchQuery: "IEEE",
  },
  {
    id: "conf_indiabioscience",
    name: "IndiaBioscience (Events, Grants & Conferences)",
    category: "conference",
    scope: "Indian life sciences meetings, fellowships, career workshops, and research symposia",
    publicationOptions: "Community event & funding discovery across Indian research institutes",
    routeBadges: ["India (National)", "Events & Grants"],
    url: "https://indiabioscience.org/",
    searchQuery: "India",
    countryCode: "IN",
  },
];

// ----------------------------------------------------------------------------
// 6. Preprint & Institutional Repositories (8)
// ----------------------------------------------------------------------------
export const PREPRINT_REPOSITORIES: DirectorySiteEntry[] = [
  {
    id: "repo_arxiv",
    name: "arXiv",
    category: "repository",
    scope: "Computer science, AI, physics, mathematics, quantitative biology, statistics",
    publicationOptions: "Free to submit & free to read (Green OA / Preprint moderation)",
    routeBadges: ["Preprint", "Free to Publish"],
    url: "https://arxiv.org/",
    searchQuery: "arXiv",
  },
  {
    id: "repo_biorxiv",
    name: "bioRxiv",
    category: "repository",
    scope: "Preprint server for biological, genomics, bioinformatics, and life sciences",
    publicationOptions: "Free to submit & free to read (non-profit Cold Spring Harbor)",
    routeBadges: ["Preprint", "Free to Publish"],
    url: "https://www.biorxiv.org/",
    searchQuery: "bioRxiv",
  },
  {
    id: "repo_medrxiv",
    name: "medRxiv",
    category: "repository",
    scope: "Preprint server for clinical, epidemiology, and health sciences research",
    publicationOptions: "Free to submit & free to read (enhanced clinical screening)",
    routeBadges: ["Preprint", "Free to Publish"],
    url: "https://www.medrxiv.org/",
    searchQuery: "medRxiv",
  },
  {
    id: "repo_ssrn",
    name: "SSRN",
    category: "repository",
    scope: "Social sciences, economics, law, management, computer science working papers",
    publicationOptions: "Free preprint posting & public download",
    routeBadges: ["Preprint", "Free to Publish"],
    url: "https://www.ssrn.com/",
    searchQuery: "SSRN",
  },
  {
    id: "repo_zenodo",
    name: "Zenodo (CERN / OpenAIRE)",
    category: "repository",
    scope: "Open research datasets, software artifacts, preprints, supplementary code with DOI",
    publicationOptions: "Free DOI minting & open repository hosting",
    routeBadges: ["Repository", "Free DOI"],
    url: "https://zenodo.org/",
    searchQuery: "Zenodo",
  },
  {
    id: "repo_osf",
    name: "OSF (Open Science Framework)",
    category: "repository",
    scope: "Preprints, preregistrations, study protocols, datasets, reproducibility workflows",
    publicationOptions: "Free open research infrastructure (Center for Open Science)",
    routeBadges: ["Repository", "Preprint"],
    url: "https://osf.io/preprints/",
    searchQuery: "OSF",
  },
  {
    id: "repo_hal",
    name: "HAL Open Archive",
    category: "repository",
    scope: "Multidisciplinary institutional open archive (French CNRS / international green OA)",
    publicationOptions: "Free Green OA self-archiving and preprint deposit",
    routeBadges: ["Green OA", "Repository"],
    url: "https://hal.science/",
    searchQuery: "HAL",
  },
  {
    id: "repo_shodhganga",
    name: "Shodhganga (INFLIBNET India Thesis Repository)",
    category: "repository",
    scope: "Official Indian doctoral theses and dissertations archive across Indian universities",
    publicationOptions: "Free national open repository for Indian PhD theses",
    routeBadges: ["India (National)", "Repository"],
    url: "https://shodhganga.inflibnet.ac.in/",
    searchQuery: "India",
    countryCode: "IN",
  },
];

// ----------------------------------------------------------------------------
// 7. Verification Portals (14) + Quartiles & Metrics + UGC-CARE Update Notice
// ----------------------------------------------------------------------------
export const VERIFICATION_PORTALS: DirectorySiteEntry[] = [
  {
    id: "ver_scopus",
    name: "Scopus Sources (Elsevier)",
    category: "verification",
    scope: "Verify active vs discontinued Scopus indexing, CiteScore, SJR, SNIP, ISSN",
    publicationOptions: "Official Scopus coverage database",
    routeBadges: ["Indexing", "Scopus"],
    url: "https://www.scopus.com/sources",
    searchQuery: "Scopus",
  },
  {
    id: "ver_wos_mjl",
    name: "Web of Science Master Journal List (Clarivate)",
    category: "verification",
    scope: "Verify SCIE, SSCI, AHCI, ESCI coverage and Journal Impact Factor eligibility",
    publicationOptions: "Official Clarivate MJL",
    routeBadges: ["Indexing", "WoS"],
    url: "https://mjl.clarivate.com/",
    searchQuery: "Web of Science",
  },
  {
    id: "ver_scimago",
    name: "SCImago Journal & Country Rank (SJR)",
    category: "verification",
    scope: "Check Q1–Q4 quartile rankings, SJR score, H-index, and subject categories",
    publicationOptions: "Scopus-derived journal ranking portal",
    routeBadges: ["Quartiles", "SJR"],
    url: "https://www.scimagojr.com/",
    searchQuery: "SJR",
  },
  {
    id: "ver_doaj",
    name: "DOAJ (Directory of Open Access Journals)",
    category: "verification",
    scope: "Verify peer-reviewed Open Access journals, APC transparency, and Diamond OA",
    publicationOptions: "Trusted OA whitelist",
    routeBadges: ["DOAJ", "Open Access"],
    url: "https://doaj.org/",
    searchQuery: "JMLR",
  },
  {
    id: "ver_crossref",
    name: "Crossref",
    category: "verification",
    scope: "Verify DOI registration, journal metadata, annual article volume, and funders",
    publicationOptions: "Official DOI & metadata registry",
    routeBadges: ["DOI Registry"],
    url: "https://www.crossref.org/",
    searchQuery: "Crossref",
  },
  {
    id: "ver_openalex",
    name: "OpenAlex",
    category: "verification",
    scope: "Open bibliometric index of sources, annual works counts, citations, and OA flags",
    publicationOptions: "Open scholarly graph",
    routeBadges: ["Open Metrics"],
    url: "https://openalex.org/",
    searchQuery: "OpenAlex",
  },
  {
    id: "ver_google_scholar",
    name: "Google Scholar Metrics",
    category: "verification",
    scope: "Check h5-index, h5-median, and citation visibility across journals/conferences",
    publicationOptions: "Citation discovery",
    routeBadges: ["Metrics"],
    url: "https://scholar.google.com/",
    searchQuery: "Machine Learning",
  },
  {
    id: "ver_pubmed",
    name: "PubMed / NLM Catalog",
    category: "verification",
    scope: "Verify MEDLINE / PMC biomedical journal indexing and NLM identifiers",
    publicationOptions: "Biomedical indexing verification",
    routeBadges: ["Biomedical"],
    url: "https://pubmed.ncbi.nlm.nih.gov/",
    searchQuery: "Indian Journal of Medical Research",
  },
  {
    id: "ver_dblp",
    name: "DBLP Computer Science Bibliography",
    category: "verification",
    scope: "Verify legitimate CS conferences, workshops, proceedings, and journals",
    publicationOptions: "CS/AI conference & journal verification",
    routeBadges: ["CS / AI"],
    url: "https://dblp.org/",
    searchQuery: "IEEE",
  },
  {
    id: "ver_semantic_scholar",
    name: "Semantic Scholar",
    category: "verification",
    scope: "Explore venue citation graphs, influential citations, and open research papers",
    publicationOptions: "Citation intelligence",
    routeBadges: ["Discovery"],
    url: "https://www.semanticscholar.org/",
    searchQuery: "Artificial Intelligence",
  },
  {
    id: "ver_issn",
    name: "ISSN International Portal",
    category: "verification",
    scope: "Confirm authentic print ISSN, eISSN, ISSN-L, country, and publisher registration",
    publicationOptions: "Official ISSN authority",
    routeBadges: ["ISSN Authority"],
    url: "https://portal.issn.org/",
    searchQuery: "ISSN",
  },
  {
    id: "ver_cope",
    name: "COPE (Committee on Publication Ethics)",
    category: "verification",
    scope: "Verify COPE membership, ethics policies, authorship & retraction standards",
    publicationOptions: "Publication ethics member check",
    routeBadges: ["Ethics"],
    url: "https://publicationethics.org/",
    searchQuery: "COPE",
  },
  {
    id: "ver_think_check_submit",
    name: "Think. Check. Submit.",
    category: "verification",
    scope: "Author checklist to screen unfamiliar journals/publishers before submitting",
    publicationOptions: "Anti-predatory checklist",
    routeBadges: ["Integrity"],
    url: "https://thinkchecksubmit.org/",
    searchQuery: "DOAJ",
  },
  {
    id: "ver_ugc",
    name: "UGC (University Grants Commission, India)",
    category: "verification",
    scope: "Official Indian higher-education public notices on journal quality & evaluation",
    publicationOptions: "Official regulatory notices (UGC-CARE list discontinued Feb 11, 2025)",
    routeBadges: ["India (National)", "Policy Notice"],
    url: "https://www.ugc.gov.in/",
    searchQuery: "India",
    countryCode: "IN",
  },
];

export const UGC_CARE_UPDATE_NOTICE = {
  title: "UGC-CARE List Discontinued (February 11, 2025)",
  effectiveDate: "2025-02-11",
  summary:
    "On February 11, 2025, the University Grants Commission (UGC) discontinued the static UGC-CARE list of journals. Indian researchers and HEIs should evaluate journals directly using peer-reviewed academic standards and primary verification registries (Scopus Sources, Web of Science MJL, DOAJ, COPE, ISSN Portal) rather than relying on archived UGC-CARE lists.",
  officialUrl: "https://www.ugc.gov.in/",
};

export const QUARTILES_AND_METRICS: MetricDefinitionItem[] = [
  {
    id: "q1",
    term: "Q1 (Top 25% — 75th–99th Percentile)",
    category: "Quartile",
    summary: "Highest-ranked quarter of journals in a subject category by CiteScore/SJR/JIF.",
    caution: "High selectivity and longer review cycles; never judge solely by quartile across fields.",
  },
  {
    id: "q2",
    term: "Q2 (Upper-Middle — 50th–74th Percentile)",
    category: "Quartile",
    summary: "Strong, well-cited peer-reviewed journals in the top half of their subject area.",
    caution: "Often provides strong acceptance probability vs prestige balance for applied studies.",
  },
  {
    id: "q3",
    term: "Q3 (Lower-Middle — 25th–49th Percentile)",
    category: "Quartile",
    summary: "Specialized or regional peer-reviewed journals indexed in Scopus/WoS.",
    caution: "Check recent coverage status carefully to confirm the title is not under re-evaluation.",
  },
  {
    id: "q4",
    term: "Q4 (Bottom 25% — 0th–24th Percentile)",
    category: "Quartile",
    summary: "Newly indexed, niche, or lower-citation journals in the fourth quartile.",
    caution: "Always inspect editorial board, peer review transparency, and active indexing before submitting.",
  },
  {
    id: "metric_jif",
    term: "Journal Impact Factor (JIF)",
    category: "Citation Metric",
    summary: "Clarivate Web of Science average citations over a 2-year window to recent articles.",
    caution: "Beware fake 'Global Impact Factor' or 'Universal Impact Factor' metrics used by predatory sites.",
  },
  {
    id: "metric_citescore",
    term: "CiteScore (Scopus)",
    category: "Citation Metric",
    summary: "Scopus 4-year citation count divided by peer-reviewed documents published in that window.",
    caution: "Always check CiteScore directly on scopus.com/sources rather than publisher marketing banners.",
  },
  {
    id: "metric_sjr",
    term: "SJR (SCImago Journal Rank)",
    category: "Citation Metric",
    summary: "Prestige-weighted citation metric derived from Scopus data (citations from top venues weigh more).",
    caution: "Category ranks differ from JIF; compare within the exact subject category.",
  },
  {
    id: "metric_snip",
    term: "SNIP (Source Normalized Impact per Paper)",
    category: "Citation Metric",
    summary: "Normalizes citation impact by the citation density of the subject field.",
    caution: "Useful when comparing mathematics/CS against higher-citation biomedical fields.",
  },
  {
    id: "metric_hindex",
    term: "H-index (Journal / Venue)",
    category: "Citation Metric",
    summary: "Venue has published h papers that have each received at least h citations.",
    caution: "Favors older, larger-volume journals over newer high-quality specialist venues.",
  },
  {
    id: "metric_issn",
    term: "ISSN / eISSN",
    category: "Identifier & Operational",
    summary: "8-digit ISO 3297 serial identifier (print ISSN and electronic eISSN).",
    caution: "Verify on portal.issn.org to catch cloned or hijacked journal websites.",
  },
  {
    id: "metric_doi",
    term: "DOI (Digital Object Identifier)",
    category: "Identifier & Operational",
    summary: "Persistent Crossref/DataCite identifier resolving to the canonical article record.",
    caution: "Legitimate indexed journals assign real resolving DOIs; test DOI resolution in Crossref.",
  },
  {
    id: "metric_acceptance",
    term: "Acceptance Rate",
    category: "Identifier & Operational",
    summary: "Share of submitted manuscripts accepted after peer review (e.g., 15–35% in selective CS venues).",
    caution: "Unusually high acceptance (>80%) paired with rapid guaranteed approval is a predatory red flag.",
  },
  {
    id: "metric_frequency",
    term: "Publication Frequency",
    category: "Identifier & Operational",
    summary: "Issues per year (monthly, quarterly, continuous article-based publishing).",
    caution: "Compare historical OpenAlex/Crossref annual counts to spot sudden abnormal paper-mill spikes.",
  },
];

// ----------------------------------------------------------------------------
// 8. Journal Finder Tools (7)
// ----------------------------------------------------------------------------
export const JOURNAL_FINDER_TOOLS: DirectorySiteEntry[] = [
  {
    id: "finder_ieee",
    name: "IEEE Publication Recommender",
    category: "finder",
    scope: "Matches manuscript title/abstract/keywords against IEEE journals & conferences",
    publicationOptions: "Shows OA vs hybrid options, estimated review times, and keywords",
    routeBadges: ["Journal Finder", "IEEE"],
    url: "https://publication-recommender.ieee.org/",
    searchQuery: "IEEE",
  },
  {
    id: "finder_elsevier",
    name: "Elsevier Journal Finder",
    category: "finder",
    scope: "Matches abstract & field against Elsevier ScienceDirect journals",
    publicationOptions: "Displays CiteScore, Impact Factor, review time, and OA/subscription APCs",
    routeBadges: ["Journal Finder", "Elsevier"],
    url: "https://journalfinder.elsevier.com/",
    searchQuery: "Elsevier",
  },
  {
    id: "finder_springer",
    name: "Springer Nature Journal Suggester",
    category: "finder",
    scope: "Matches manuscript text to Springer & BMC journals with editorial stats",
    publicationOptions: "Shows Hybrid vs Gold OA fee estimates and first-decision timelines",
    routeBadges: ["Journal Finder", "Springer"],
    url: "https://journalsuggester.springernature.com/",
    searchQuery: "Springer",
  },
  {
    id: "finder_wiley",
    name: "Wiley Journal Finder",
    category: "finder",
    scope: "Recommends Wiley journals based on title, abstract, and discipline",
    publicationOptions: "Highlights Hybrid subscription ($0) and Gold OA options",
    routeBadges: ["Journal Finder", "Wiley"],
    url: "https://journalfinder.wiley.com/",
    searchQuery: "Wiley",
  },
  {
    id: "finder_tandf",
    name: "Taylor & Francis Journal Suggester",
    category: "finder",
    scope: "Matches manuscript abstract to Taylor & Francis & Routledge journals",
    publicationOptions: "Displays subject match, OA options, and turnaround guidance",
    routeBadges: ["Journal Finder", "Taylor & Francis"],
    url: "https://authorservices.taylorandfrancis.com/publishing-your-research/choosing-a-journal/journal-suggester/",
    searchQuery: "Taylor & Francis",
  },
  {
    id: "finder_doaj",
    name: "DOAJ Journal Search (Zero-APC Filter)",
    category: "finder",
    scope: "Search verified Open Access journals and filter explicitly for 'Without APCs'",
    publicationOptions: "Best public discovery tool for Diamond OA ($0 fee) journals worldwide",
    routeBadges: ["Diamond OA Finder", "DOAJ"],
    url: "https://doaj.org/",
    searchQuery: "JMLR",
  },
  {
    id: "finder_jane",
    name: "JANE (Journal/Author Name Estimator)",
    category: "finder",
    scope: "Biomedical & life sciences abstract matcher backed by PubMed/MEDLINE",
    publicationOptions: "Finds matching biomedical journals, related articles, and potential reviewers",
    routeBadges: ["Journal Finder", "Biomedical"],
    url: "https://jane.biosemantics.org/",
    searchQuery: "Medical Research",
  },
];

// ----------------------------------------------------------------------------
// 9. IEEE Official Resources (10 links + process note)
// ----------------------------------------------------------------------------
export const IEEE_PROCESS_NOTE =
  "IEEE Publishing Note: Most IEEE Transactions & Journals are Hybrid — choosing the traditional subscription route has $0 mandatory APC (check specific journal overlength page charges). Fully Open Access titles such as IEEE Access charge an APC ($2,160 USD as published; check open.ieee.org for institutional/member discounts). IEEE conferences require PDF validation via IEEE PDF eXpress.";

export const IEEE_OFFICIAL_RESOURCES: DirectorySiteEntry[] = [
  {
    id: "ieee_xplore",
    name: "IEEE Xplore Digital Library",
    category: "ieee",
    scope: "Official archive of IEEE journals, transactions, standards, and conference proceedings",
    publicationOptions: "Read & verify published IEEE journal/conference scopes",
    routeBadges: ["IEEE", "Archive"],
    url: "https://ieeexplore.ieee.org/",
    searchQuery: "IEEE",
  },
  {
    id: "ieee_author_center",
    name: "IEEE Author Center",
    category: "ieee",
    scope: "Step-by-step author hub for formatting, peer review, ethics, and post-acceptance steps",
    publicationOptions: "Templates, reference guides, and editorial policies",
    routeBadges: ["IEEE", "Guidelines"],
    url: "https://journals.ieeeauthorcenter.ieee.org/",
    searchQuery: "IEEE Transactions",
  },
  {
    id: "ieee_open",
    name: "IEEE Open",
    category: "ieee",
    scope: "Overview of IEEE Open Access journals, hybrid OA options, and institutional accounts",
    publicationOptions: "Gold OA & Hybrid OA programs",
    routeBadges: ["IEEE", "Open Access"],
    url: "https://open.ieee.org/",
    searchQuery: "IEEE Access",
  },
  {
    id: "ieee_apc_pricing",
    name: "IEEE Article Processing Charges (APC) Schedule",
    category: "ieee",
    scope: "Official IEEE APC rates, IEEE Access ($2,160), member discounts, and waiver eligibility",
    publicationOptions: "Transparent official fee schedule",
    routeBadges: ["IEEE", "APC Policy"],
    url: "https://open.ieee.org/for-authors/article-processing-charges/",
    searchQuery: "IEEE Access",
  },
  {
    id: "ieee_pub_recommender",
    name: "IEEE Publication Recommender",
    category: "ieee",
    scope: "Match your paper abstract and keywords to IEEE journals and upcoming conferences",
    publicationOptions: "Official IEEE matching tool",
    routeBadges: ["IEEE", "Finder"],
    url: "https://publication-recommender.ieee.org/",
    searchQuery: "IEEE",
  },
  {
    id: "ieee_author_portal",
    name: "IEEE Author Portal (Submission Tracking)",
    category: "ieee",
    scope: "Central manuscript submission and peer-review status tracking across IEEE journals",
    publicationOptions: "Submission portal",
    routeBadges: ["IEEE", "Submission"],
    url: "https://ieee.atyponrex.com/",
    searchQuery: "IEEE Transactions",
  },
  {
    id: "ieee_template_selector",
    name: "IEEE Template Selector",
    category: "ieee",
    scope: "Download official LaTeX (IEEEtran) and Word templates matched to exact journal/conference",
    publicationOptions: "Official templates",
    routeBadges: ["IEEE", "Templates"],
    url: "https://template-selector.ieee.org/",
    searchQuery: "IEEE",
  },
  {
    id: "ieee_ethics",
    name: "IEEE Publishing Ethics & Author Responsibilities",
    category: "ieee",
    scope: "Plagiarism, duplicate submission, authorship, AI-generated text, and data policies",
    publicationOptions: "Mandatory compliance rules",
    routeBadges: ["IEEE", "Ethics"],
    url: "https://journals.ieeeauthorcenter.ieee.org/become-an-ieee-journal-author/publishing-ethics/",
    searchQuery: "IEEE",
  },
  {
    id: "ieee_conferences_hub",
    name: "IEEE Conferences & Events Directory",
    category: "ieee",
    scope: "Search official IEEE-sponsored conferences and verify legitimate CFP listings",
    publicationOptions: "Conference proceedings",
    routeBadges: ["IEEE", "Conferences"],
    url: "https://www.ieee.org/conferences/",
    searchQuery: "IEEE",
  },
  {
    id: "ieee_pdf_express",
    name: "IEEE PDF eXpress",
    category: "ieee",
    scope: "Mandatory PDF compliance verification tool for camera-ready IEEE conference papers",
    publicationOptions: "Camera-ready PDF validation",
    routeBadges: ["IEEE", "Camera-Ready"],
    url: "https://ieee-pdf-express.org/",
    searchQuery: "IEEE",
  },
];

// ----------------------------------------------------------------------------
// 10. India ONOS & Funding Links (3 links + eligibility caveat)
// ----------------------------------------------------------------------------
export const INDIA_ONOS_CAVEAT =
  "Eligibility Caveat: One Nation One Subscription (ONOS) provides nationwide journal read access across participating government-funded Indian HEIs and R&D laboratories. APC funding or OA waivers are NOT automatic for every institution or researcher — always confirm whether your specific university/institute is an active ONOS/consortium member with an APC agreement, or check ANRF/CSIR/ICMR grant rules before choosing a paid OA route.";

export const INDIA_ONOS_FUNDING_LINKS: DirectorySiteEntry[] = [
  {
    id: "onos_portal",
    name: "ONOS — One Nation One Subscription Portal",
    category: "onos",
    scope: "National Government of India e-journal consortium managed via INFLIBNET",
    publicationOptions: "Institutional subscription access & publisher framework details",
    routeBadges: ["India (National)", "ONOS"],
    url: "https://www.onos.gov.in/",
    searchQuery: "India",
    countryCode: "IN",
  },
  {
    id: "onos_inflibnet",
    name: "INFLIBNET Centre (Information and Library Network)",
    category: "onos",
    scope: "Coordinator for ONOS, Shodhganga, e-ShodhSindhu, and Indian academic infrastructure",
    publicationOptions: "Institutional eligibility lists, repositories & librarian support",
    routeBadges: ["India (National)", "Infrastructure"],
    url: "https://www.inflibnet.ac.in/",
    searchQuery: "India",
    countryCode: "IN",
  },
  {
    id: "onos_anrf",
    name: "ANRF / SERB (Anusandhan National Research Foundation)",
    category: "onos",
    scope: "National research grants, project contingency/publication support, and fellowships in India",
    publicationOptions: "Check active grant guidelines for eligible publication fee reimbursement",
    routeBadges: ["India (National)", "Funding"],
    url: "https://anrfonline.in/",
    searchQuery: "India",
    countryCode: "IN",
  },
];

// ----------------------------------------------------------------------------
// 11. Recommended Strategy for Indian & Budget-Conscious Researchers (7 rows)
// ----------------------------------------------------------------------------
export const INDIA_STARTING_STRATEGY: IndiaStrategyRow[] = [
  {
    id: "strat_1",
    priority: "1",
    scenario: "Zero-Budget Indian National Venues",
    recommendedPath: "CSIR-NIScPR (IJEMS, IJBB, IJEB), ICMR (IJMR), INSA Proceedings",
    expectedAuthorCost: "₹0 ($0 APC)",
    notes: "Verify scope and indexing in Scopus/WoS/PubMed directly before submission.",
  },
  {
    id: "strat_2",
    priority: "2",
    scenario: "Zero-Fee International Prestige Journals",
    recommendedPath: "Hybrid IEEE Transactions, Elsevier, Springer, Wiley (Traditional Track)",
    expectedAuthorCost: "₹0 mandatory APC",
    notes: "Select traditional subscription publication; check overlength page charges first.",
  },
  {
    id: "strat_3",
    priority: "3",
    scenario: "Zero-Fee Global Diamond OA (CS / ML / AI)",
    recommendedPath: "JMLR, TMLR, DOAJ 'Without APC' filtered journals",
    expectedAuthorCost: "₹0 ($0 APC)",
    notes: "Immediate open access to readers with zero cost to authors.",
  },
  {
    id: "strat_4",
    priority: "4",
    scenario: "Institutional Agreements & ONOS Check",
    recommendedPath: "Verify institute library Read-and-Publish / ACM Open / ONOS status",
    expectedAuthorCost: "₹0 to discounted",
    notes: "Essential for ACM (100% OA since Jan 1, 2026) and publisher OA deals.",
  },
  {
    id: "strat_5",
    priority: "5",
    scenario: "Rapid Priority & Green OA Sharing",
    recommendedPath: "arXiv / bioRxiv / Zenodo + Green OA institutional repository",
    expectedAuthorCost: "₹0 ($0)",
    notes: "Follow publisher embargo policy before uploading the Author Accepted Manuscript.",
  },
  {
    id: "strat_6",
    priority: "6",
    scenario: "Funded Gold OA Submissions",
    recommendedPath: "IEEE Access ($2,160), PLOS ONE, Scientific Reports + grant/waiver",
    expectedAuthorCost: "~₹1.8L+ unless waived/funded",
    notes: "Use the USD -> INR calculator including GST/tax and ask for fee waivers if unfunded.",
  },
  {
    id: "strat_7",
    priority: "7",
    scenario: "Post-2025 Quality & Regulatory Screening",
    recommendedPath: "Check Scopus, WoS MJL, DOAJ, COPE & ISSN (skip discontinued UGC-CARE)",
    expectedAuthorCost: "Free verification",
    notes: "UGC-CARE was discontinued on Feb 11, 2025; evaluate primary indexing & peer review directly.",
  },
];

// ----------------------------------------------------------------------------
// 12. Step-by-Step Publishing Process (Steps 1-6 + 16 sections + peer review table)
// ----------------------------------------------------------------------------
export const PUBLISHING_PROCESS_STEPS: PublishingStepItem[] = [
  {
    stepNumber: 1,
    title: "Scope Matching & Registry Verification",
    summary:
      "Shortlist 3–5 peer-reviewed target venues matching your study domain and budget, then verify active indexing (Scopus, WoS, DOAJ) and ISSN authenticity.",
    deliverables: [
      "Primary & backup journal shortlist",
      "Confirmed publication route (Diamond OA / Hybrid $0 / Funded Gold OA)",
      "Verified ISSN/eISSN and active indexing snapshot",
    ],
  },
  {
    stepNumber: 2,
    title: "Manuscript Structuring & Template Formatting",
    summary:
      "Organize the paper into standard scholarly sections and apply the venue's exact LaTeX/DOCX layout, word/page caps, and citation style.",
    deliverables: [
      "Formatted PDF/LaTeX using official template",
      "High-resolution figures & reproducible tables",
      "Consistent reference formatting with DOIs",
    ],
  },
  {
    stepNumber: 3,
    title: "Ethics, Similarity & Compliance Pre-Check",
    summary:
      "Audit similarity, AI usage disclosures, ethics/IRB approvals, conflict-of-interest statements, funding acknowledgments, and data/code availability.",
    deliverables: [
      "All mandatory declarations included",
      "Anonymized PDF if double-blind review",
      "Cover letter tailored to Editor-in-Chief",
    ],
  },
  {
    stepNumber: 4,
    title: "Portal Submission & Editorial Screening",
    summary:
      "Submit through the official publisher portal (never email to unverified addresses) and pass initial technical + editorial desk screening.",
    deliverables: [
      "Manuscript tracking ID",
      "All co-author ORCIDs & confirmation emails",
      "Compliance check passed (no missing files)",
    ],
  },
  {
    stepNumber: 5,
    title: "Peer Review, Revisions & Point-by-Point Rebuttal",
    summary:
      "Address every reviewer comment constructively with tracked manuscript changes and a polite, evidence-backed response letter.",
    deliverables: [
      "Clean & highlighted/tracked revised manuscript",
      "Point-by-point Response to Reviewers",
      "Updated data/experiments if requested",
    ],
  },
  {
    stepNumber: 6,
    title: "Acceptance, License Signing, Proofs & Publication",
    summary:
      "Verify OA vs subscription selection carefully before signing copyright/license forms, review galley proofs within 48h, and archive per Green OA rules.",
    deliverables: [
      "Signed publishing agreement (correct OA/subscription choice)",
      "Checked final galley proofs & author names/affiliations",
      "Published canonical DOI + Zenodo/Green OA archive",
    ],
  },
];

export const STANDARD_MANUSCRIPT_SECTIONS: string[] = [
  "1. Title & Running Header",
  "2. Author List, Affiliations & ORCIDs",
  "3. Abstract (Structured or Unstructured)",
  "4. Keywords / Index Terms",
  "5. Introduction",
  "6. Related Work / Literature Review",
  "7. Problem Formulation / Research Gap",
  "8. Methodology / Materials & Methods",
  "9. System Architecture / Experimental Setup",
  "10. Results & Quantitative Analysis",
  "11. Discussion & Interpretation",
  "12. Limitations & Threats to Validity",
  "13. Conclusion & Future Work",
  "14. Acknowledgments & Funding",
  "15. Ethics, COI, Data & AI Disclosures",
  "16. References & Appendices",
];

export const PEER_REVIEW_STATUS_TABLE: PeerReviewStatusRow[] = [
  {
    status: "Submitted to Journal / Manuscript Received",
    meaning: "Portal received files; awaiting initial editorial office technical check.",
    authorAction: "Ensure all co-authors confirmed authorship links if prompted.",
  },
  {
    status: "With Editor / Under Editorial Assessment",
    meaning: "Editor-in-Chief or Associate Editor is assessing scope, novelty, and fit.",
    authorAction: "Wait 1–3 weeks before sending a polite status inquiry.",
  },
  {
    status: "Under Review / Reviewers Invited",
    meaning: "Invited domain experts are evaluating technical rigor and clarity.",
    authorAction: "Normal review window is 4–12 weeks depending on discipline.",
  },
  {
    status: "Required Reviews Completed / Decision in Process",
    meaning: "Minimum peer reviews are back and the editor is synthesizing the decision.",
    authorAction: "Decision email usually arrives within a few days to 2 weeks.",
  },
  {
    status: "Minor Revision / Major Revision",
    meaning: "Manuscript has merit; acceptance depends on addressing reviewer feedback.",
    authorAction: "Submit tracked changes + itemized rebuttal before the portal deadline.",
  },
  {
    status: "Accepted / In Production / Proofs",
    meaning: "Editorial approval complete; moving to licensing, typesetting, and DOI assignment.",
    authorAction: "Double-check license choice (free subscription vs paid OA) and inspect proofs fast.",
  },
  {
    status: "Desk Rejected / Rejected",
    meaning: "Out of scope, methodological gap, or formatting/ethics failure.",
    authorAction: "Use reviewer notes to strengthen the paper and submit to your backup venue.",
  },
];

// ----------------------------------------------------------------------------
// 13. 12-Item Submission Preparation Checklist
// ----------------------------------------------------------------------------
export const SUBMISSION_CHECKLIST_ITEMS: ChecklistGuideItem[] = [
  {
    id: "chk_scope",
    category: "Venue Fit",
    title: "Confirmed Aims, Scope & Article Type Match",
    detail: "Verified recent issues of the target journal publish papers in your exact sub-topic and article format.",
  },
  {
    id: "chk_indexing",
    category: "Verification",
    title: "Verified Active Indexing (Scopus / WoS / DOAJ / ISSN)",
    detail: "Checked primary registries directly (not legacy UGC-CARE lists) and confirmed ISSN matches the official site.",
  },
  {
    id: "chk_fees",
    category: "Budget & Route",
    title: "Confirmed Publication Route & Exact Fee / Waiver Policy",
    detail: "Verified whether submission uses $0 Diamond OA, $0 Hybrid traditional track, institutional deal, or budgeted APC.",
  },
  {
    id: "chk_template",
    category: "Formatting",
    title: "Applied Official Venue Template, Margins & Page Limits",
    detail: "Formatted using the publisher's current LaTeX/Word template within page, abstract, and word limits.",
  },
  {
    id: "chk_blinding",
    category: "Peer Review",
    title: "Checked Double-Blind vs Single-Blind Anonymization",
    detail: "Removed author names, affiliations, grant IDs, and identifying PDF metadata if double-blind review is required.",
  },
  {
    id: "chk_figures",
    category: "Visuals",
    title: "Verified High-Resolution Figures & Editable Tables",
    detail: "Checked DPI (300+ dpi for halftones, vector EPS/PDF for line art), axis labels, and table captions.",
  },
  {
    id: "chk_citations",
    category: "References",
    title: "Validated Citation Style & Resolving DOIs",
    detail: "Cross-checked every citation against bibliography entries using exact venue style (IEEE, APA, natbib, etc.).",
  },
  {
    id: "chk_similarity",
    category: "Integrity",
    title: "Screened Text Similarity & Self-Plagiarism",
    detail: "Verified proper quotation/paraphrasing and zero undisclosed text recycling from prior papers.",
  },
  {
    id: "chk_declarations",
    category: "Compliance",
    title: "Included Ethics, Funding & Conflict-of-Interest Statements",
    detail: "Added IRB/ethics approval numbers, CRediT author contributions, funding grants, and COI disclosure.",
  },
  {
    id: "chk_ai_data",
    category: "Compliance",
    title: "Added Generative AI Disclosure & Data/Code Availability",
    detail: "Complied with publisher AI policy and linked Zenodo/GitHub/OSF artifacts or justified data restrictions.",
  },
  {
    id: "chk_authors",
    category: "Authorship",
    title: "Confirmed All Co-Author Approvals & ORCID iDs",
    detail: "Verified author order, corresponding author email, affiliations, and co-author sign-off on the final PDF.",
  },
  {
    id: "chk_cover_letter",
    category: "Submission Docs",
    title: "Prepared Tailored Cover Letter & Suggested Reviewers",
    detail: "Summarized novelty, venue fit, and confirmed manuscript is not under consideration elsewhere.",
  },
];

// ----------------------------------------------------------------------------
// 14. 10-Point Predatory Journal Red-Flag Verification Checklist
// ----------------------------------------------------------------------------
export const PREDATORY_RED_FLAGS: PredatoryRedFlagItem[] = [
  {
    id: "flag_spam",
    title: "Unsolicited Flattering Email Invitations",
    detail: "Generic emails praising unrelated past papers and urging rapid submission with steep discounts.",
    verifyAction: "Never follow email links; look up the journal independently via Scopus/DOAJ/ISSN Portal.",
  },
  {
    id: "flag_speed",
    title: "Guaranteed or Unrealistically Fast Acceptance (e.g., 48h–7 days)",
    detail: "Legitimate expert peer review cannot reliably complete rigorous evaluation in days.",
    verifyAction: "Check published dates (Received -> Accepted) on recent articles in the journal archive.",
  },
  {
    id: "flag_fake_metrics",
    title: "Bogus Impact Metrics (GIF, UIF, SJIF, ICV marketed as 'Impact Factor')",
    detail: "Predatory sites invent look-alike impact scores because they lack Clarivate JIF or Scopus CiteScore.",
    verifyAction: "Verify JIF only on mjl.clarivate.com and CiteScore only on scopus.com/sources.",
  },
  {
    id: "flag_hijacked_issn",
    title: "Cloned Website or Mismatched ISSN / Publisher Domain",
    detail: "Hijacked journals copy a reputable title/ISSN onto a look-alike domain with personal/third-party payment links.",
    verifyAction: "Verify the canonical URL directly in portal.issn.org, DOAJ, and Scopus Sources.",
  },
  {
    id: "flag_hidden_fees",
    title: "Hidden or Sudden Post-Acceptance APC Demands",
    detail: "Author fee policy is missing, vague, or revealed only after a quick 'acceptance letter'.",
    verifyAction: "Demand clear written fee schedules on the official site before submitting.",
  },
  {
    id: "flag_broad_scope",
    title: "Implausibly Broad 'Everything Journal' Scope",
    detail: "Claims to cover medicine, quantum physics, literature, and civil engineering in one tiny journal.",
    verifyAction: "Check editorial board expertise and published article consistency.",
  },
  {
    id: "flag_board",
    title: "Unverifiable or Fake Editorial Board Members",
    detail: "Listed editors have no institutional profiles, broken links, or did not consent to serve.",
    verifyAction: "Spot-check 3–5 editors' university pages or ORCID/DBLP/Google Scholar profiles.",
  },
  {
    id: "flag_ethics",
    title: "Missing Peer-Review, Retraction, or COPE Ethics Policies",
    detail: "No clear explanation of peer review process, plagiarism checks, or retraction handling.",
    verifyAction: "Check COPE membership and clear ethical publishing documentation.",
  },
  {
    id: "flag_ugc_claim",
    title: "Claims 'UGC-CARE Approved' After Feb 11, 2025",
    detail: "Sites still advertising 'New 2025/2026 UGC-CARE Listed' badges are exploiting outdated terminology.",
    verifyAction: "Remember UGC discontinued the UGC-CARE list on Feb 11, 2025; verify primary indexing instead.",
  },
  {
    id: "flag_layout",
    title: "Broken DOIs, Copy-Editing Errors, or Gmail/WhatsApp Submissions",
    detail: "Legitimate scholarly journals use institutional submission portals and resolving Crossref DOIs.",
    verifyAction: "Test 2–3 recent article DOIs via doi.org/crossref.org before trusting the site.",
  },
];

export const ALL_DIRECTORY_SITES: DirectorySiteEntry[] = [
  ...FREE_INDIAN_JOURNALS,
  ...INDIAN_NATIONAL_ORGANIZATIONS,
  ...INTERNATIONAL_PUBLISHERS,
  ...CS_AI_CORE_JOURNALS,
  ...CONFERENCE_PLATFORMS,
  ...PREPRINT_REPOSITORIES,
  ...JOURNAL_FINDER_TOOLS,
  ...VERIFICATION_PORTALS,
  ...IEEE_OFFICIAL_RESOURCES,
  ...INDIA_ONOS_FUNDING_LINKS,
];
