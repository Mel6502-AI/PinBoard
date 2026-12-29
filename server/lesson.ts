import { createSecret, hashSecret } from "./security.js";

type LiveSession = {
  activityId: string;
  roundId: string;
  joinToken: string;
  joinUrl: string;
  qrDataUrl: string;
  expiresAt: string;
};

export type Member = {
  joinToken: string;
  capability: string;
  nickname?: string;
  participants: Map<string, string>;
};

// One per running classroom. A private pass follows a lesson, while the QR
// admits new arrivals and a response capability works for just one activity.
// Never put passes or links between a student's rounds in the saved library.
export class Lesson {
  private current?: LiveSession;
  private readonly members = new Map<string, Member>();

  get session() { return this.current; }

  start(session: LiveSession, replacing?: string) {
    if (!replacing || replacing !== this.current?.joinToken) this.end();
    this.current = session;
  }

  end() {
    this.current = undefined;
    this.members.clear();
  }

  admit(member: Member) {
    if (this.current?.joinToken !== member.joinToken) return undefined;
    const pass = createSecret(32);
    this.members.set(hashSecret(pass), member);
    return pass;
  }

  member(pass: string | null) {
    return pass ? this.members.get(hashSecret(pass)) : undefined;
  }
}
