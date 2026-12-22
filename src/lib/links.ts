// Pura e síncrona: sem rede, sem banco. Link encurtado NÃO é expandido aqui;
// quem resolve o destino é o yt-dlp, no worker.

// Já sem o "www." (tirado antes da comparação).
const HOSTS_TIKTOK = new Set(["tiktok.com"]);
const HOSTS_INSTAGRAM = new Set(["instagram.com"]);
const HOST_ENCURTADO = "vm.tiktok.com";

export type Origem = "tiktok" | "instagram";

export function origemDoLink(link: string): Origem {
  return new URL(link).hostname.includes("instagram") ? "instagram" : "tiktok";
}

/**
 * Normaliza uma linha; null se não for link de um host aceito. A forma devolvida é
 * a canônica e é a identidade do vídeo (a deduplicação compara por igualdade
 * exata): `https`, host em minúsculas sem `www.`, sem query nem fragmento e sem
 * barra final. O worker grava `recipes.source_url` nesta mesma forma. O encurtado
 * (`vm.tiktok.com`) não entra: o caminho inteiro dele é a identidade.
 */
function normalizar(linha: string): string | null {
  let u: URL;
  try {
    u = new URL(linha);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const host = u.hostname.toLowerCase();
  if (host === HOST_ENCURTADO || host === "www." + HOST_ENCURTADO) {
    // No encurtado o caminho inteiro é a identidade; fica como veio.
    return u.href;
  }
  const semWww = host.replace(/^www\./, "");
  if (!HOSTS_TIKTOK.has(semWww) && !HOSTS_INSTAGRAM.has(semWww)) return null;
  return "https://" + semWww + u.pathname.replace(/\/$/, "");
}

/** Quebra por linha; devolve os links normalizados e deduplicados, e as linhas descartadas. */
export function separarLinhas(texto: string): { links: string[]; ignorados: string[] } {
  const links = new Set<string>();
  const ignorados: string[] = [];
  for (const bruta of texto.split(/\r?\n/)) {
    const linha = bruta.trim();
    if (!linha) continue;
    const link = normalizar(linha);
    if (link) links.add(link);
    else ignorados.push(linha);
  }
  return { links: [...links], ignorados };
}

export function extrairLinks(texto: string): string[] {
  return separarLinhas(texto).links;
}
