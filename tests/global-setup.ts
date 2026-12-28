// Roda UMA vez por rodada, antes de qualquer teste — e esse "antes de qualquer teste" é o ponto
// todo: é o único instante em que o banco ainda tem o que estava lá antes da suíte. A partir do
// primeiro `withDb`, o que houver nas tabelas é lixo de teste.
import { config } from "dotenv";
config({ path: ".env.test" });

import { createServiceClient } from "@/lib/supabase/db";
import { salvarAntesDeLimpar } from "./helpers/salvaguarda";

export const PASTA_DA_SALVAGUARDA = "tests/.backup-banco";

export default async function salvaguarda() {
  const caminho = await salvarAntesDeLimpar(createServiceClient(), PASTA_DA_SALVAGUARDA);
  if (caminho) {
    console.log(`\n  O banco tinha dados de uso. Cópia antes da limpeza: ${caminho}\n`);
  }
}
