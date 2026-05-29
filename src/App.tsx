import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate, Outlet } from "react-router-dom";
import { AuthProvider, useAuth } from "@/contexts/AuthContext";
import LoginPage from "./pages/LoginPage";
import ForgotPasswordPage from "./pages/ForgotPasswordPage";
import ResetPasswordPage from "./pages/ResetPasswordPage";
import DashboardPage from "./pages/DashboardPage";
import LeadsPage from "./pages/LeadsPage";
import LeadDetailPage from "./pages/LeadDetailPage";
import TesteWhatsAppPage from "./pages/TesteWhatsAppPage";
import DisparosPage from "./pages/DisparosPage";
import Sidebar from "./components/Sidebar";
import { Loader2 } from "lucide-react";

const queryClient = new QueryClient();

// Dev-only: permite acessar as rotas protegidas sem login. Nunca ativa em build de produção.
const devBypassActive = () =>
  import.meta.env.DEV && sessionStorage.getItem("dev-bypass") === "1";

// Rota /dev — liga o bypass e manda pro dashboard (somente em dev).
function DevEntry() {
  if (!import.meta.env.DEV) return <Navigate to="/login" replace />;
  sessionStorage.setItem("dev-bypass", "1");
  return <Navigate to="/" replace />;
}

// Rota /dev/off — desliga o bypass e volta pro login.
function DevExit() {
  sessionStorage.removeItem("dev-bypass");
  return <Navigate to="/login" replace />;
}

function ProtectedLayout() {
  const { session, loading } = useAuth();
  const bypass = devBypassActive();

  if (loading && !bypass) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!session && !bypass) return <Navigate to="/login" replace />;

  return (
    <div className="flex min-h-screen bg-background">
      {bypass && !session && (
        <div className="fixed top-0 inset-x-0 z-[100] bg-amber-500 text-black text-center text-xs font-semibold py-1">
          DEV MODE — bypass de login ativo (sem sessão real). Acesse /dev/off para sair.
        </div>
      )}
      <Sidebar />
      <main className="flex-1 overflow-y-auto">
        <Outlet />
      </main>
    </div>
  );
}

function PublicRoute() {
  const { session, loading } = useAuth();
  if (loading) return null;
  if (session) return <Navigate to="/" replace />;
  return <LoginPage />;
}

const App = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Toaster />
      <BrowserRouter>
        <AuthProvider>
          <Routes>
            <Route path="/dev" element={<DevEntry />} />
            <Route path="/dev/off" element={<DevExit />} />
            <Route path="/login" element={<PublicRoute />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/redefinir-senha" element={<ResetPasswordPage />} />
            <Route element={<ProtectedLayout />}>
              <Route path="/" element={<DashboardPage />} />
              <Route path="/leads" element={<LeadsPage />} />
              <Route path="/leads/:id" element={<LeadDetailPage />} />
              <Route path="/disparos" element={<DisparosPage />} />
              <Route path="/teste-whatsapp" element={<TesteWhatsAppPage />} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </AuthProvider>
      </BrowserRouter>
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;
