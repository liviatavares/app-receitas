"use client";

import { useState, type FormEvent } from "react";
import { createBrowserSupabase } from "@/lib/supabase/client";

type Estado = "digitando" | "enviando" | "enviado" | "erro";

export default function Login() {
  const [email, setEmail] = useState("");
  const [estado, setEstado] = useState<Estado>("digitando");

  async function entrar(e: FormEvent) {
    e.preventDefault();
    setEstado("enviando");
    const { error } = await createBrowserSupabase().auth.signInWithOtp({
      email,
      // Só a conta que já existe entra: não deixa o site disparar e-mail para qualquer endereço.
      options: { shouldCreateUser: false, emailRedirectTo: `${window.location.origin}/auth/callback` },
    });
    setEstado(error ? "erro" : "enviado");
  }

  return (
    <main style={{ maxWidth: 360, margin: "20vh auto", padding: 24 }}>
      <h1>Receitas &amp; Despensa</h1>
      {estado === "enviado" ? (
        <p>Pronto! Abra o link que enviamos para {email} para entrar.</p>
      ) : (
        <form onSubmit={entrar}>
          <label htmlFor="email">Seu e-mail</label>
          <input
            id="email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(ev) => setEmail(ev.target.value)}
            style={{ display: "block", width: "100%", margin: "8px 0 16px", padding: 8 }}
          />
          <button type="submit" disabled={estado === "enviando"}>
            {estado === "enviando" ? "Enviando…" : "Enviar link de acesso"}
          </button>
          {estado === "erro" && <p role="alert">Não deu para enviar o link. Tente de novo.</p>}
        </form>
      )}
    </main>
  );
}
