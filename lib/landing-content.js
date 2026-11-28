// Landing page copy. Kept apart from components so wording can change without touching layout.
// Every claim here describes something Hosptic does today.

export const NAV_LINKS = [
  { label: "Product", href: "#product" },
  { label: "How it works", href: "#how-it-works" },
  { label: "Security", href: "#security" },
];

export const HERO = {
  headline: "Turn Healthcare Data Into",
  accent: "Better Decisions",
  description:
    "Transform complex hospital datasets into meaningful insights. Ask questions, uncover patterns and understand your healthcare data with Hosptic.",
  screenshotCaption: "Hosptic answering a question about a sample maternity dataset.",
};

export const HOW_IT_WORKS = {
  eyebrow: "How it works",
  title: "From your data to clear answers in three steps",
  description: "Upload your hospital data, ask questions in plain language and get statistics you can check.",
  steps: [
    { icon: "Upload", title: "Upload dataset", text: "Add a CSV or Excel file. Hosptic profiles every column and flags quality issues." },
    { icon: "MessageSquareText", title: "Ask your question", text: "Write it in plain language, like “Does length of stay differ by ward?”" },
    { icon: "ChartNoAxesColumn", title: "Get results", text: "Read the finding, check the chart and numbers, and save a PDF report." },
  ],
};

export const FEATURES = {
  eyebrow: "Features",
  title: "Everything you need to analyse healthcare data",
  description: "A focused set of tools for hospitals, researchers and administrators.",
  items: [
    { icon: "Sparkles", title: "Natural-language analysis", text: "Hosptic picks a suitable statistical test and runs it on your rows." },
    { icon: "ChartNoAxesColumn", title: "Clear visualisations", text: "Box plots, histograms, bar and scatter charts with every number behind them." },
    { icon: "FileText", title: "PDF reports", text: "Turn any answer into a report with the method, findings and limitations." },
  ],
};

export const HIGHLIGHTS = [
  {
    id: "datasets",
    eyebrow: "Datasets",
    title: "Keep your hospital data organised and ready",
    text: "Upload, preview and check the quality of your datasets in one place.",
    image: { src: "/landing/datasets.webp", width: 2000, height: 480, zoom: true, alt: "The Datasets page listing Maternal Outcomes 2025 with 1,797 rows and 7 columns, status Ready." },
  },
  {
    id: "reports",
    eyebrow: "Reports",
    title: "Turn analysis into shareable reports",
    text: "Generate PDF reports for reviews, decisions and presentations.",
    image: { src: "/landing/report.webp", width: 1241, height: 769, alt: "The top of a Hosptic PDF report: the title, the summary panel with the question, method, dataset and result, and the key findings." },
  },
  {
    id: "team",
    eyebrow: "Team",
    title: "Work together with your hospital team",
    text: "Invite colleagues and give each one a role: Administrator, Researcher, Analyst or Viewer.",
    image: { src: "/landing/roles.webp", width: 1384, height: 720, zoom: true, alt: "The permissions table showing what Administrators, Researchers, Analysts and Viewers can do." },
  },
];

export const SECURITY = {
  eyebrow: "Security",
  title: "Your data stays private and secure",
  text: "Built for sensitive hospital records.",
  points: [
    "Role-based access on every request",
    "Each organisation's data separated in the database",
    "Personal data columns kept out of the AI",
    "Encrypted connections and secure sessions",
  ],
  note: "Compliance with local data protection rules depends on how your organisation deploys and governs Hosptic.",
};

export const FINAL_CTA = {
  title: "Ask your first question of your hospital data",
  description: "Create an account for your organisation and upload your first dataset.",
};

export const FOOTER_LINKS = [
  { label: "Product", href: "#product" },
  { label: "How it works", href: "#how-it-works" },
  { label: "Security", href: "#security" },
  { label: "Sign In", href: "/login" },
  { label: "Create account", href: "/register" },
];
