import {
  ArrowLeft,
  ArrowLeftRight,
  Ban,
  BookOpen,
  Check,
  CircleAlert,
  Link2,
  Moon,
  Pencil,
  Plus,
  Power,
  Refrigerator,
  Save,
  Search,
  ShoppingBasket,
  SlidersHorizontal,
  Trash2,
  Sun,
  TriangleAlert,
  X,
} from "lucide-react";

/**
 * Os ícones do guia: conjunto Lucide, traço de 1,75 px em grade de 24, exibidos a 20.
 *
 * O nome é o do guia, não o da biblioteca: a tela pede "falta", não "TriangleAlert". Trocar de
 * conjunto um dia é mexer só neste mapa.
 *
 * `aria-hidden` sempre: o guia manda ícone acompanhado de texto, exceto fechar e tema, e nesses
 * dois quem nomeia é o aria-label do botão. Ícone nunca é o nome acessível de nada.
 */
const MAPA = {
  receitas: BookOpen,
  despensa: Refrigerator,
  compras: ShoppingBasket,
  importar: Link2,
  ajustes: SlidersHorizontal,
  lapis: Pencil,
  fechar: X,
  confirma: Check,
  // A troca: ela tem com o que fazer, com outro nome. Duas setas, e não um ✓, porque ✓ é a
  // resposta de quem tem o ingrediente que a receita nomeia.
  troca: ArrowLeftRight,
  falta: TriangleAlert,
  nolist: Ban,
  busca: Search,
  erro: CircleAlert,
  claro: Sun,
  escuro: Moon,
  rodando: Power,
  desligado: Power,
  voltar: ArrowLeft,
  mais: Plus,
  salvar: Save,
  remover: Trash2,
} as const;

export type NomeDeIcone = keyof typeof MAPA;

export default function Icone({ nome }: { nome: NomeDeIcone }) {
  const Desenho = MAPA[nome];
  return <Desenho size={20} strokeWidth={1.75} aria-hidden focusable={false} />;
}
