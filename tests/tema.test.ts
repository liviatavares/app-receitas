import { describe, expect, it } from "vitest";
import { temaDoCookie } from "@/lib/tema";

describe("temaDoCookie", () => {
  it("aceita os dois temas", () => {
    expect(temaDoCookie("claro")).toBe("claro");
    expect(temaDoCookie("escuro")).toBe("escuro");
  });

  it("sem cookie, ninguém escolheu: quem manda é o sistema", () => {
    expect(temaDoCookie(undefined)).toBeNull();
  });

  it("cookie estragado não vira tema", () => {
    expect(temaDoCookie("roxo")).toBeNull();
    expect(temaDoCookie("")).toBeNull();
    expect(temaDoCookie("CLARO")).toBeNull();
  });
});
