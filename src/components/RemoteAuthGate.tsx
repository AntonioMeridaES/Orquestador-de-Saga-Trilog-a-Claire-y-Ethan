import React from 'react';
import { Loader2, LogIn, ShieldCheck } from 'lucide-react';

interface RemoteAuthGateProps {
  loading: boolean;
  configured: boolean;
  error: string | null;
  onSignIn: () => void;
}

export const RemoteAuthGate: React.FC<RemoteAuthGateProps> = ({
  loading,
  configured,
  error,
  onSignIn,
}) => {
  return (
    <div className="min-h-screen text-[#0f172a] relative overflow-x-hidden flex items-center justify-center p-4">
      <div className="bg-orb-top-left" aria-hidden="true" />
      <div className="bg-orb-bottom-right" aria-hidden="true" />

      <div
        role="region"
        aria-label="Acceso remoto protegido"
        style={{
          background: 'var(--glass-bg-elevated)',
          backdropFilter: 'var(--glass-blur)',
          WebkitBackdropFilter: 'var(--glass-blur)',
          border: '1px solid var(--glass-border)',
          boxShadow: 'var(--glass-shadow)',
        }}
        className="relative z-10 w-full max-w-md rounded-[28px] p-7 space-y-5"
      >
        <div className="flex items-center gap-3.5">
          <span
            className="w-11 h-11 rounded-[14px] flex items-center justify-center shrink-0 shadow-sm text-white"
            style={{ background: 'linear-gradient(135deg, #0ea5e9, #8b5cf6)' }}
          >
            <ShieldCheck className="w-5 h-5" aria-hidden="true" />
          </span>
          <div>
            <h1 className="text-lg font-bold tracking-tight text-[#0f172a] leading-tight">
              Orquestador de Saga
            </h1>
            <p className="text-xs font-medium text-[#64748b] leading-tight mt-0.5">
              Acceso remoto protegido · Cuenta Google autorizada
            </p>
          </div>
        </div>

        <p className="text-xs text-[#475569] leading-relaxed">
          Este despliegue exige iniciar sesión con una cuenta Google autorizada con correo
          verificado. El token de sesión se conserva exclusivamente en memoria durante esta
          pestaña y nunca se guarda en <span className="font-mono text-[11px]">localStorage</span>.
        </p>

        {!configured && (
          <div
            role="alert"
            className="px-4 py-3 rounded-[14px] bg-[#f59e0b]/12 border border-[#f59e0b]/35 text-xs text-[#92400e] leading-relaxed"
          >
            Configura las variables <span className="font-mono text-[11px]">VITE_FIREBASE_*</span>{' '}
            en el entorno para habilitar el inicio de sesión con Google.
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="px-4 py-3 rounded-[14px] bg-[#ef4444]/10 border border-[#ef4444]/30 text-xs text-[#b91c1c] leading-relaxed font-medium"
          >
            {error}
          </div>
        )}

        <button
          type="button"
          disabled={loading || !configured}
          onClick={onSignIn}
          className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-full text-xs font-semibold text-white bg-gradient-to-r from-[#0ea5e9] to-[#8b5cf6] hover:brightness-105 disabled:opacity-55 transition-all shadow-sm cursor-pointer"
        >
          {loading ? (
            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          ) : (
            <LogIn className="w-4 h-4" aria-hidden="true" />
          )}
          <span>{loading ? 'Verificando identidad...' : 'Iniciar sesión con Google'}</span>
        </button>

        <p className="text-[11px] text-center text-[#64748b] font-mono">
          Nivel de seguridad L2 · RS256 · Lista blanca verificada
        </p>
      </div>
    </div>
  );
};
