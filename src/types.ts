export type Category = 'dental' | 'health' | 'vision';
export type Status = 'pending' | 'approved' | 'priority' | 'passed' | 'calling' | 'booked' | 'failed';
export interface Provider {
  id: string; category: Category; name: string; practice?: string; specialty: string;
  photoUrl?: string; address: string; lat: number; lng: number; distanceMi: number; driveMin?: number;
  network: { insurer: 'Delta Dental' | 'Aetna' | 'VSP'; plan: string; inNetwork: boolean; verified: 'directory' | 'phone' | 'unverified' };
  acceptingNew: boolean | null;
  ratings: { source: string; score: number; count: number }[];
  reviewHighlights: { pros: string[]; cons: string[] };
  cost: { label: string; estimateUsd: number | [number, number]; note?: string }[];
  availability: { nextOpen?: string; source: 'online' | 'phone' | 'unknown'; slots?: string[] };
  hours?: string; phone: string; website?: string; languages?: string[];
  flags?: string[];
  status: Status; selectedSlot?: string | null; notes?: string; callLog?: { at: string; summary: string }[]; updatedAt: string;
}
