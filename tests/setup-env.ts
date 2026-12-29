// Carrega as variáveis do stack local do Supabase (veja .env.test.example).
import { config } from "dotenv";
import { portaDeTeste } from "./helpers/porta";

config({ path: ".env.test" });

// E recusa o banco de uso, por arquivo de teste. O `globalSetup` já trava a rodada inteira; isto
// aqui cobre quem rodar um arquivo só com `--no-isolate` ou sem o setup global, e custa uma
// comparação de número.
portaDeTeste(process.env.SUPABASE_URL);
