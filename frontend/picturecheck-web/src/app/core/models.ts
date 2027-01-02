// Wat de API teruggeeft; zie GroupViews.cs. Momenten zijn Unix-milliseconden. Een onderwerp heet hier "word".

export interface Config {
  turnstile: string | null;
  vapid: string;
  cameraRequired: boolean;
  mail: boolean;
}

export interface Account {
  email: string | null;
  name: string | null;
  /** Mag op dit adres het beheer openen. */
  admin: boolean;
}

export type PlayerStatus = 'active' | 'pending' | 'left' | 'removed';

export interface AdminOverview {
  codeRequests: {
    id: string;
    email: string;
    at: number;
    result: 'refused' | 'failed' | 'sent' | 'used' | 'bounced';
    version: string | null;
  }[];
  users: {
    id: string;
    name: string | null;
    email: string | null;
    created: number;
    groups: { id: string; name: string; status: PlayerStatus }[];
  }[];
  groups: {
    id: string;
    name: string;
    isPublic: boolean;
    active: number;
    players: number;
    word: string | null;
  }[];
}

export interface AdminGroup {
  id: string;
  name: string;
  isPublic: boolean;
  created: number;
  players: { id: string; name: string; score: number; status: PlayerStatus; isHost: boolean }[];
  more: boolean;
  words: AdminWord[];
}

export interface AdminWord {
  id: string;
  word: string;
  created: number;
  status: ChatWord['status'];
  points: number | null;
  chosenBy: string | null;
  winner: string | null;
  photos: {
    id: string;
    status: JudgedStatus | 'pending' | 'late' | 'gone';
    created: number;
    name: string;
  }[];
  comments: { id: string; text: string; created: number; name: string; deletedBy: string | null }[];
}

export interface MyGroup {
  id: string;
  name: string;
  status: 'active' | 'pending';
  word: string | null;
}

export interface OpenGroup {
  id: string;
  name: string;
  players: number;
}

export interface Invite {
  name: string;
  isPublic: boolean;
  status: 'active' | 'pending' | 'removed' | 'left' | null;
  /** Zonder (juiste) link naar een open groep: de spelleider moet akkoord geven. */
  needsApproval: boolean;
  /** De link is vernieuwd en deze werkt niet meer. */
  expired: boolean;
}

export interface Player {
  id: string;
  name: string;
  score: number;
  wins: number;
  /** Speelt zonder account. */
  guest: boolean;
  /** Keek een dag niet in de groep en telt niet mee voor het aantal stemmen. */
  idle: boolean;
}

export interface Vote {
  playerId: string;
  up: boolean;
}

export type JudgedStatus = 'approved' | 'rejected' | 'fake';

export interface CurrentWord {
  id: string;
  word: string;
  comments: number;
  chosenBy: string;
  created: number;
  expires: number;
  points: number;
  bonus: number;
  tooHard: number;
  next: { at: number; points: number } | null;
  nights: [number, number][];
  blocked: number | null;
  attemptsLeft: number;
  rejectedPenalty: number;
  held: string | null;
  refusalsNeeded: number;
  refusals: number;
  myRefusal: boolean;
  refusers: string[] | null;
  canRefuse: boolean;
  canSubmit: boolean;
}

/** Wat nodig is om een foto als fake te melden. */
export interface Reportable {
  reports: number;
  myReport: boolean;
  reporters: string[] | null;
  penalty: number | null;
}

export interface PendingPhoto extends Reportable {
  id: string;
  playerId: string;
  created: number;
  inReview: boolean;
  /** Wanneer het oordeel vanzelf valt; null zolang de foto in de wachtrij staat. */
  autoAt: number | null;
  nights: [number, number][];
  points: number;
  up: number;
  down: number;
  votes: Vote[];
  myVote: boolean | null;
}

export interface Attempt {
  id: string;
  playerId: string;
  status: JudgedStatus;
  votes: Vote[];
  reporters: string[];
}

export interface PastWord extends Reportable {
  id: string;
  word: string;
  status: 'won' | 'fake' | 'refused' | 'expired';
  winnerId: string | null;
  points: number | null;
  chosenBy: string;
  chooserPoints: number | null;
  photoId: string | null;
  comments: number;
  refusers: string[] | null;
  canReport: boolean;
}

export interface GroupState {
  now: number;
  reportsNeeded: number;
  group: {
    id: string;
    name: string;
    isPublic: boolean;
    hostId: string;
    pickerId: string;
    invite: string;
  };
  me: { id: string; isHost: boolean; push: boolean; email: string | null };
  canChoose: boolean;
  race: { why: 'refused' | 'expired' | 'late'; word?: string } | null;
  anyoneAt: number | null;
  anyoneNights: [number, number][];
  night: number | null;
  goal: number;
  champion: { id: string; name: string; points: number } | null;
  word: CurrentWord | null;
  players: Player[];
  requests: Player[];
  photos: PendingPhoto[];
  attempts: Attempt[];
  history: PastWord[];
}

export interface Comment {
  id: string;
  text: string;
  created: number;
  playerId: string;
  name: string;
  /** Naam van wie de reactie verwijderde; de tekst is dan leeg. */
  deletedBy: string | null;
}

export interface ChatPhoto {
  id: string;
  status: 'approved' | 'rejected' | 'fake';
  name: string;
  created: number;
  votes: Vote[];
  reporters: string[];
}

export interface ChatWord {
  id: string;
  word: string;
  created: number;
  status: 'open' | PastWord['status'];
  points: number | null;
  photoId: string | null;
  chosenBy: string | null;
  chooserPoints: number | null;
  winner: string | null;
  comments: Comment[];
  photos: ChatPhoto[];
}

export interface Chat {
  more: boolean;
  words: ChatWord[];
}
