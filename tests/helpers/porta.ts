/**
 * A porta do banco de USO. O stack de teste é o mesmo projeto com todas as portas +1000
 * (`supabase-test/supabase/config.jsonc`), então a porta distingue os dois sem ambiguidade — e um
 * `.env.test` velho, de antes da separação, sempre mostra esta aqui.
 */
export const PORTA_DE_USO = 54321;

/**
 * A porta do `SUPABASE_URL` carregado, se for a de um banco de teste. Explode se for a do banco
 * de uso, se a variável faltar, ou se a URL não tiver porta.
 *
 * Existe porque `reset()` apaga as tabelas de uso antes e depois de CADA teste: apontar a suíte
 * para o banco errado não dá erro, dá silêncio e um banco vazio.
 */
export function portaDeTeste(url: string | undefined): number {
  if (!url) {
    throw new Error(
      "SUPABASE_URL não está definida. Rode `npm run db:test` e `npm run test:env` antes da suíte.",
    );
  }
  let porta: string;
  try {
    porta = new URL(url).port;
  } catch {
    throw new Error(`SUPABASE_URL não é uma URL: ${url}`);
  }
  if (!porta) throw new Error(`SUPABASE_URL sem porta: ${url}. A suíte precisa saber qual banco é.`);
  if (Number(porta) === PORTA_DE_USO) {
    throw new Error(
      `RECUSADO: ${url} é o banco de uso, e a suíte APAGA as tabelas de uso a cada teste. `
        + "Este .env.test é de antes da separação dos bancos. "
        + "Rode `npm run test:env` para regerá-lo apontando para o stack de teste (55321).",
    );
  }
  return Number(porta);
}
