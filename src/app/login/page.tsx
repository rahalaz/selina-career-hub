
"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

export default function LoginPage() {
  const router = useRouter();
  const supabase = createClient();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError("");

    const { error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (error) {
      setError("Email atau password tidak valid. Silakan periksa kembali.");
      setLoading(false);
      return;
    }

    router.replace("/");
    router.refresh();
  }

  return (
    <main style={{
      minHeight: "100vh",
      display: "grid",
      placeItems: "center",
      padding: "24px",
      background: "linear-gradient(135deg,#edf4ff,#f4f1ff,#f8fbff)",
      fontFamily: "Arial, sans-serif",
    }}>
      <section style={{
        width: "100%",
        maxWidth: "430px",
        background: "#fff",
        padding: "42px 35px",
        borderRadius: "24px",
        boxShadow: "0 20px 60px #647da51c",
        border: "1px solid #edf0f7",
      }}>
        <div style={{ textAlign: "center", marginBottom: "34px" }}>
          <div style={{
            width: "58px",
            height: "58px",
            margin: "0 auto 15px",
            display: "grid",
            placeItems: "center",
            borderRadius: "18px",
            background: "linear-gradient(135deg,#85a9ed,#607fc9)",
            color: "#fff",
            fontSize: "29px",
            fontWeight: 800,
          }}>S</div>

          <h1 style={{
            margin: 0,
            color: "#34496f",
            fontSize: "26px",
            fontWeight: 800,
          }}>
            selina<span style={{ color: "#7695dc" }}>.</span>
          </h1>

          <p style={{
            margin: "7px 0 0",
            color: "#9ba8bc",
            fontSize: "10px",
            letterSpacing: "2px",
            fontWeight: 700,
          }}>
            CAREER HUB
          </p>
        </div>

        <div style={{ marginBottom: "25px" }}>
          <h2 style={{
            color: "#34496f",
            fontSize: "21px",
            margin: "0 0 8px",
          }}>
            Welcome back!
          </h2>

          <p style={{
            color: "#8995a9",
            fontSize: "13px",
            lineHeight: 1.6,
            margin: 0,
          }}>
            Sign in to continue your career journey.
          </p>
        </div>

        <form onSubmit={handleLogin}>
          <label style={{
            display: "block",
            color: "#50617e",
            fontSize: "12px",
            fontWeight: 700,
            marginBottom: "8px",
          }}>
            Email address
          </label>

          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Enter your email"
            autoComplete="username"
            required
            style={{
              width: "100%",
              padding: "14px",
              borderRadius: "10px",
              border: "1px solid #e5eaf2",
              outlineColor: "#7695dc",
              marginBottom: "20px",
              boxSizing: "border-box",
              fontSize: "13px",
            }}
          />

          <label style={{
            display: "block",
            color: "#50617e",
            fontSize: "12px",
            fontWeight: 700,
            marginBottom: "8px",
          }}>
            Password
          </label>

          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Enter your password"
            autoComplete="current-password"
            required
            style={{
              width: "100%",
              padding: "14px",
              borderRadius: "10px",
              border: "1px solid #e5eaf2",
              outlineColor: "#7695dc",
              marginBottom: "18px",
              boxSizing: "border-box",
              fontSize: "13px",
            }}
          />

          {error && (
            <p style={{
              padding: "11px",
              borderRadius: "9px",
              background: "#fff0f0",
              color: "#c35b67",
              fontSize: "12px",
              lineHeight: 1.5,
            }}>
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={loading}
            style={{
              width: "100%",
              padding: "14px",
              border: "none",
              borderRadius: "10px",
              background: loading ? "#a5b8df" : "#718fd4",
              color: "#fff",
              fontSize: "13px",
              fontWeight: 700,
              cursor: loading ? "wait" : "pointer",
            }}
          >
            {loading ? "Signing in..." : "Sign in to your workspace →"}
          </button>
        </form>

        <p style={{
          textAlign: "center",
          color: "#a0aabd",
          fontSize: "10px",
          marginTop: "28px",
        }}>
          Private workspace · Authorized access only
        </p>
      </section>
    </main>
  );
}
