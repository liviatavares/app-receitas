// Roda UMA vez por rodada, antes de qualquer teste — e esse "antes de qualquer teste" é o ponto
// todo: é o único instante em que o banco ainda tem o que estava lá antes da suíte. A partir do
// primeiro `withDb`, o que houver nas tabelas é lixo de teste.
import { config } from "dotenv";
config({ path: ".env.test" });

import { createServiceClient } from "@/lib/supabase/db";
import { salvarAntesDeLimpar } from "./helpers/salvaguarda";
import { portaDeTeste } from "./helpers/porta";

export const PASTA_DA_SALVAGUARDA = "tests/.backup-banco";

export default async function salvaguarda() {
  // A trava vem ANTES da cópia, e explode em vez de copiar: um `.env.test` apontando para o banco
  // de uso não é caso de "copiar e seguir", é caso de não rodar. Em 29/12/2026 um `.env.test` de
  // antes da separação sobreviveu num worktree e a suíte apagou 12 receitas, a despensa e a fila.
  // A cópia salvou — mas o certo é a suíte se recusar a rodar.
  portaDeTeste(process.env.SUPABASE_URL);

  const caminho = await salvarAntesDeLimpar(createServiceClient(), PASTA_DA_SALVAGUARDA);
  if (caminho) {
    console.log(`\n  O banco tinha dados de uso. Cópia antes da limpeza: ${caminho}\n`);
  }
}
