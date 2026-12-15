// ══════════════════════════════════════
// PSEUDONYMES CLIENTS
// Les noms de clients ne partent jamais vers l'IA : on les remplace
// par « Client#1 », « Client#2 »… dans le contexte et dans les
// messages, puis on remet les vrais noms dans la réponse.
// ══════════════════════════════════════

const cle = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const echapper = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export class Pseudonymes {
  private codes = new Map<string, string>();   // nom normalisé → code
  private noms = new Map<number, string>();    // numéro → nom affiché

  code(nom: string): string {
    const k = cle(nom);
    let c = this.codes.get(k);
    if (!c) {
      const n = this.codes.size + 1;
      c = `Client#${n}`;
      this.codes.set(k, c);
      this.noms.set(n, nom.trim());
    }
    return c;
  }

  // Remplace les noms dans les listes de clients du contexte (modifie l'objet)
  masquerContexte(ctx: Record<string, unknown>): Record<string, unknown> {
    const listes = [
      (ctx.clients_periode as { meilleurs?: unknown[] } | undefined)?.meilleurs,
      ctx.impayes_par_client as unknown[] | undefined,
      (ctx.clients_a_relancer as { principaux?: unknown[] } | undefined)?.principaux,
    ];
    for (const liste of listes) {
      for (const it of (liste || []) as { client?: string }[]) {
        if (it.client) it.client = this.code(it.client);
      }
    }
    return ctx;
  }

  // Remplace dans un texte libre les noms déjà connus (question de l'admin,
  // historique de la conversation). Les plus longs d'abord : « Awa Diallo »
  // avant « Awa ».
  masquerTexte(texte: string): string {
    const noms = [...this.noms.entries()]
      .filter(([, nom]) => nom.length >= 3)
      .sort((a, b) => b[1].length - a[1].length);
    let t = texte;
    for (const [n, nom] of noms) {
      const re = new RegExp(`(?<![\\p{L}\\p{N}])${echapper(nom)}(?![\\p{L}\\p{N}])`, 'giu');
      t = t.replace(re, `Client#${n}`);
    }
    return t;
  }

  // Remet les vrais noms dans la réponse de l'IA
  restaurer(texte: string): string {
    return texte.replace(/Client\s?#\s?(\d+)/gi, (m, n) => this.noms.get(Number(n)) ?? m);
  }
}
