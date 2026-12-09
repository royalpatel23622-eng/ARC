import type { QuoteCategory, SyllabusStatus } from '@/lib/types';

export interface PresetQuote {
  quote_text: string;
  author: string;
  source: string;
  category: QuoteCategory;
  interpretation: string;
  tags: string[];
}

export const QUOTE_CATEGORIES: QuoteCategory[] = [
  'Entrepreneurship',
  'Discipline',
  'Leadership',
  'Ambition',
  'Focus',
  'Personal Growth',
  'Strategy',
  'Philosophy',
  'Negotiation',
  'Execution',
  'Resilience',
  'Creativity',
];

/**
 * Curated verified quote collection.
 * All attributions specify the actual speaker/character/work accurately and can be edited by the user.
 */
export const VERIFIED_STARTER_QUOTES: PresetQuote[] = [
  {
    quote_text: 'Make something people want.',
    author: 'Paul Graham',
    source: 'Y Combinator Motto',
    category: 'Entrepreneurship',
    interpretation: 'Every venture succeeds or fails on solving a real, urgent user problem.',
    tags: ['startups', 'product', 'yc'],
  },
  {
    quote_text: 'Sometimes you gotta run before you can walk.',
    author: 'Tony Stark',
    source: 'Iron Man (2008)',
    category: 'Entrepreneurship',
    interpretation: 'Build momentum with real prototypes instead of waiting for perfect conditions.',
    tags: ['iron-man', 'speed', 'building'],
  },
  {
    quote_text: 'Stay hungry. Stay foolish.',
    author: 'Stewart Brand (popularized by Steve Jobs)',
    source: 'Whole Earth Catalog (1974) / Stanford Commencement (2005)',
    category: 'Entrepreneurship',
    interpretation: 'Keep an urgent curiosity and never become complacent after early wins.',
    tags: ['curiosity', 'startups'],
  },
  {
    quote_text: 'I don’t have dreams, I have goals.',
    author: 'Harvey Specter',
    source: 'Suits (Season 1)',
    category: 'Ambition',
    interpretation: 'Turn abstract ambition into concrete milestones with deadlines.',
    tags: ['suits', 'execution', 'goals'],
  },
  {
    quote_text: 'The people who are crazy enough to think they can change the world are the ones who do.',
    author: 'Apple Inc.',
    source: 'Think Different Campaign (1997)',
    category: 'Ambition',
    interpretation: 'Ambitious products require conviction before consensus catches up.',
    tags: ['apple', 'vision'],
  },
  {
    quote_text: 'We are what we repeatedly do. Excellence, then, is not an act, but a habit.',
    author: 'Will Durant (summarizing Aristotle)',
    source: 'The Story of Philosophy (1926)',
    category: 'Discipline',
    interpretation: 'Daily study and execution systems outperform occasional bursts of motivation.',
    tags: ['habits', 'discipline'],
  },
  {
    quote_text: 'You have power over your mind—not outside events. Realize this, and you will find strength.',
    author: 'Marcus Aurelius',
    source: 'Meditations',
    category: 'Discipline',
    interpretation: 'Direct energy strictly toward your own focus, preparation, and response.',
    tags: ['stoicism', 'discipline', 'mindset'],
  },
  {
    quote_text: 'Before you are a leader, success is all about growing yourself. When you become a leader, success is all about growing others.',
    author: 'Jack Welch',
    source: 'Winning (2005)',
    category: 'Leadership',
    interpretation: 'Build personal mastery first, then multiply capability across your team.',
    tags: ['leadership', 'team'],
  },
  {
    quote_text: 'A man who doesn’t spend time with his family can never be a real man.',
    author: 'Don Vito Corleone',
    source: 'The Godfather (1972)',
    category: 'Leadership',
    interpretation: 'Protect core relationships even while building ambitious ventures.',
    tags: ['godfather', 'values', 'balance'],
  },
  {
    quote_text: 'Simplicity is about subtracting the obvious and adding the meaningful.',
    author: 'John Maeda',
    source: 'The Laws of Simplicity (2006)',
    category: 'Focus',
    interpretation: 'Keep products, notes, and daily plans focused on what truly moves the needle.',
    tags: ['design', 'clarity', 'focus'],
  },
  {
    quote_text: 'It is not enough to be busy; so are the ants. The question is: what are we busy about?',
    author: 'Henry David Thoreau',
    source: 'Letter to H.G.O. Blake (1857)',
    category: 'Focus',
    interpretation: 'Audit your daily tasks to make sure motion translates into meaningful progress.',
    tags: ['priorities', 'focus'],
  },
  {
    quote_text: 'The impediment to action advances action. What stands in the way becomes the way.',
    author: 'Marcus Aurelius',
    source: 'Meditations (Book 5.20)',
    category: 'Personal Growth',
    interpretation: 'Treat difficult chapters, failed mocks, and blockers as the exact training ground.',
    tags: ['stoicism', 'growth', 'resilience'],
  },
  {
    quote_text: 'Waste no more time arguing about what a good man should be. Be one.',
    author: 'Marcus Aurelius',
    source: 'Meditations (Book 10.16)',
    category: 'Personal Growth',
    interpretation: 'Close the gap between reflection and immediate daily action.',
    tags: ['stoicism', 'action'],
  },
  {
    quote_text: 'Strategy is about making choices, trade-offs; it’s about deliberately choosing to be different.',
    author: 'Michael E. Porter',
    source: 'Harvard Business Review ("What Is Strategy?", 1996)',
    category: 'Strategy',
    interpretation: 'Saying no to low-value distractions is what gives your strategy edge.',
    tags: ['strategy', 'positioning'],
  },
  {
    quote_text: 'Win a no-win situation by rewriting the rules.',
    author: 'Harvey Specter',
    source: 'Suits',
    category: 'Strategy',
    interpretation: 'When constraints seem fixed, step back and change the frame of the problem.',
    tags: ['suits', 'strategy', 'negotiation'],
  },
  {
    quote_text: 'Never hate your enemies. It affects your judgment.',
    author: 'Don Vito Corleone (attributed in screenplay)',
    source: 'The Godfather (1972) / Mario Puzo',
    category: 'Negotiation',
    interpretation: 'Keep decision-making objective and unclouded by ego or anger.',
    tags: ['godfather', 'calm', 'negotiation'],
  },
  {
    quote_text: 'He who has a why to live can bear almost any how.',
    author: 'Friedrich Nietzsche',
    source: 'Twilight of the Idols (1889)',
    category: 'Philosophy',
    interpretation: 'Clear long-term purpose sustains discipline through grueling preparation.',
    tags: ['philosophy', 'purpose'],
  },
  {
    quote_text: 'Greatness is not a gift; it is forged under pressure.',
    author: 'ARC Archive Note',
    source: 'Personal Principle',
    category: 'Resilience',
    interpretation: 'Consistent difficult reps build durable skill.',
    tags: ['discipline', 'resilience'],
  },
];

export const JEE_SUBJECT_PRESETS: Array<{
  name: string;
  code: string;
  color: string;
  target_hours: number;
  chapters: Array<{ name: string; status?: SyllabusStatus }>;
}> = [
  {
    name: 'Physics',
    code: 'PHY',
    color: '#2563EB',
    target_hours: 180,
    chapters: [
      { name: 'Units, Dimensions & Vectors' },
      { name: 'Kinematics' },
      { name: 'Laws of Motion & Friction' },
      { name: 'Work, Energy & Power' },
      { name: 'Rotational Motion' },
      { name: 'Gravitation' },
      { name: 'Thermodynamics & KTG' },
      { name: 'Electrostatics & Capacitance' },
      { name: 'Current Electricity' },
      { name: 'Magnetism & EMI' },
      { name: 'Optics' },
      { name: 'Modern Physics' },
    ],
  },
  {
    name: 'Chemistry',
    code: 'CHEM',
    color: '#0EA5E9',
    target_hours: 150,
    chapters: [
      { name: 'Mole Concept & Stoichiometry' },
      { name: 'Atomic Structure' },
      { name: 'Chemical Bonding' },
      { name: 'Chemical Thermodynamics' },
      { name: 'Equilibrium (Chemical & Ionic)' },
      { name: 'Electrochemistry' },
      { name: 'Chemical Kinetics' },
      { name: 'Coordination Compounds' },
      { name: 'General Organic Chemistry (GOC)' },
      { name: 'Hydrocarbons & Functional Groups' },
    ],
  },
  {
    name: 'Mathematics',
    code: 'MATH',
    color: '#4F46E5',
    target_hours: 200,
    chapters: [
      { name: 'Sets, Relations & Functions' },
      { name: 'Quadratic Equations & Complex Numbers' },
      { name: 'Sequences & Series' },
      { name: 'Permutations, Combinations & Binomial' },
      { name: 'Matrices & Determinants' },
      { name: 'Limits, Continuity & Differentiability' },
      { name: 'Applications of Derivatives' },
      { name: 'Indefinite & Definite Integration' },
      { name: 'Differential Equations' },
      { name: 'Coordinate Geometry (Straight Lines & Conics)' },
      { name: 'Vectors & 3D Geometry' },
      { name: 'Probability & Statistics' },
    ],
  },
];

export const PROJECT_WORKSPACE_STARTERS = [
  {
    name: 'LeadSense',
    category: 'Business / SaaS',
    color: '#2563EB',
    description: 'AI-driven lead intelligence and outreach workflow venture.',
  },
  {
    name: 'Startup Diaries',
    category: 'Media / Content',
    color: '#0EA5E9',
    description: 'Founder interviews, ecosystem stories, and shorts distribution.',
  },
  {
    name: 'Personal Development',
    category: 'Growth',
    color: '#10B981',
    description: 'Core habits, reading curriculum, communication, and physical fitness.',
  },
  {
    name: 'Future Ventures',
    category: 'Exploration',
    color: '#6366F1',
    description: 'Research notes, market theses, and early experiments.',
  },
];
