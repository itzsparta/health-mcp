import { DurableObject } from "cloudflare:workers";

const MAX_ATTEMPTS = 10;
const WINDOW_MS = 60_000;

/**
 * Compteur strict d'essais de mot de passe, une instance par adresse IP. Le binding « ratelimits » de Cloudflare
 * ne suffit pas : il compte par machine, et ouvrir une connexion par essai le contourne.
 * shortcut: compteur en mémoire, remis à zéro si l'objet est évincé ; passer au stockage si 10 essais par éviction gênent.
 */
export class PasswordLimiter extends DurableObject<Env> {
  private attempts: number[] = [];

  allow(): boolean {
    const now = Date.now();
    this.attempts = this.attempts.filter((t) => t > now - WINDOW_MS);
    if (this.attempts.length >= MAX_ATTEMPTS) return false;
    this.attempts.push(now);
    return true;
  }
}
