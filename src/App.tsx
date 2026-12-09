import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  BookOpen,
  Building2,
  LayoutDashboard,
  Menu,
  RotateCcw,
  ShieldCheck,
  Terminal,
  X,
} from 'lucide-react';
import { AccountsView } from './components/AccountsView.tsx';
import { ApiSandboxView } from './components/ApiSandboxView.tsx';
import { AuditView } from './components/AuditView.tsx';
import { DocsView } from './components/DocsView.tsx';
import {
  PostTransactionModal,
  RegisterAccountModal,
  ReverseTransactionModal,
  TransferModal,
} from './components/Modals.tsx';
import { OverviewView } from './components/OverviewView.tsx';
import { TransactionsView } from './components/TransactionsView.tsx';
import { ApiClientError, ledgerApi } from './lib/api.ts';
import type { LedgerTransaction, OverviewMetrics } from './types/ledger.ts';

type NavTab = 'overview' | 'accounts' | 'transactions' | 'audit' | 'sandbox' | 'docs';

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'overview', label: 'Visão Geral', icon: LayoutDashboard },
  { id: 'accounts', label: 'Contas e Extratos', icon: Building2 },
  { id: 'transactions', label: 'Livro-Razão', icon: ArrowLeftRight },
  { id: 'audit', label: 'Auditoria e Eventos', icon: ShieldCheck },
  { id: 'sandbox', label: 'API e OpenAPI 3.1', icon: Terminal },
  { id: 'docs', label: 'Documentação e ADRs', icon: BookOpen },
];

export function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [overview, setOverview] = useState<OverviewMetrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);

  const [newAccountOpen, setNewAccountOpen] = useState(false);
  const [newTransactionOpen, setNewTransactionOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [reversingTx, setReversingTx] = useState<LedgerTransaction | null>(null);
  const [transactionAccountId, setTransactionAccountId] = useState<string | undefined>(undefined);
  const [resetting, setResetting] = useState(false);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await ledgerApi.getOverview();
      setOverview(data);
      setRefreshToken((n) => n + 1);
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : 'Não foi possível conectar à API do livro-razão.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  function handleSelectAccount(accountId: string) {
    setSelectedAccountId(accountId);
    setActiveTab('accounts');
  }

  function handleOpenNewTransaction(accountId?: string) {
    setTransactionAccountId(accountId);
    setNewTransactionOpen(true);
  }

  async function handleResetDemo() {
    setResetting(true);
    setError(null);
    try {
      const res = await ledgerApi.resetDemoData();
      setOverview(res.overview);
      setRefreshToken((n) => n + 1);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Falha ao restaurar os dados iniciais.');
    } finally {
      setResetting(false);
    }
  }

  const activeNav = NAV_ITEMS.find((item) => item.id === activeTab) ?? NAV_ITEMS[0];
  const accounts = overview?.accounts ?? [];

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      {/* Fundo Mobile */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/40 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Barra Lateral de Navegação */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-slate-200 bg-white transition-transform duration-150 lg:static lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-slate-200 px-5">
          <button
            type="button"
            onClick={() => {
              setActiveTab('overview');
              setMobileMenuOpen(false);
            }}
            className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            NorthBridge Ledger
          </button>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Fechar menu"
            className="rounded p-1.5 text-slate-500 hover:bg-slate-100 lg:hidden"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <nav className="flex-1 space-y-1 p-3" aria-label="Navegação principal">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = item.id === activeTab;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left text-sm font-medium transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-700">NorthBridge Financial</p>
          <p className="mt-0.5 text-xs text-slate-500">API v1 · BRL e USD em centavos</p>
          <button
            type="button"
            onClick={() => void handleResetDemo()}
            disabled={resetting}
            className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50 whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            {resetting ? 'Restaurando...' : 'Restaurar Dados Iniciais'}
          </button>
        </div>
      </aside>

      {/* Conteúdo Principal */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-slate-200 bg-white px-5 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Abrir menu de navegação"
              className="rounded-md p-2 text-slate-600 hover:bg-slate-100 hover:text-slate-900 lg:hidden"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <nav aria-label="Caminho atual" className="flex min-w-0 items-center gap-2 text-sm">
              <span className="hidden text-slate-400 sm:inline whitespace-nowrap">NorthBridge</span>
              <span className="hidden text-slate-300 sm:inline" aria-hidden="true">
                /
              </span>
              <span className="truncate font-semibold text-slate-900">{activeNav.label}</span>
            </nav>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setTransferOpen(true)}
              className="hidden rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 sm:inline-flex whitespace-nowrap shrink-0"
            >
              Transferir
            </button>
            <button
              type="button"
              onClick={() => handleOpenNewTransaction(selectedAccountId ?? undefined)}
              className="rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              Novo Lançamento
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1360px] flex-1 px-5 py-6 lg:px-8 lg:py-8">
          {error && (
            <div className="mb-6 flex items-center justify-between gap-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
              <span>{error}</span>
              <button
                type="button"
                onClick={() => void loadOverview()}
                className="font-medium underline whitespace-nowrap"
              >
                Tentar novamente
              </button>
            </div>
          )}

          {activeTab === 'overview' && (
            <OverviewView
              overview={overview}
              loading={loading}
              onSelectAccount={handleSelectAccount}
              onNavigateTransactions={() => setActiveTab('transactions')}
              onNavigateAudit={() => setActiveTab('audit')}
              onOpenNewAccount={() => setNewAccountOpen(true)}
              onOpenNewTransaction={handleOpenNewTransaction}
              onOpenTransfer={() => setTransferOpen(true)}
            />
          )}

          {activeTab === 'accounts' && (
            <AccountsView
              accounts={accounts}
              selectedAccountId={selectedAccountId}
              onSelectAccount={(id) => setSelectedAccountId(id)}
              onOpenNewAccount={() => setNewAccountOpen(true)}
              onOpenNewTransaction={(id) => handleOpenNewTransaction(id)}
              onRefreshAll={loadOverview}
              refreshToken={refreshToken}
            />
          )}

          {activeTab === 'transactions' && (
            <TransactionsView
              accounts={accounts}
              refreshToken={refreshToken}
              onSelectAccount={handleSelectAccount}
              onOpenNewTransaction={handleOpenNewTransaction}
              onOpenTransfer={() => setTransferOpen(true)}
              onRequestReverse={(tx) => setReversingTx(tx)}
            />
          )}

          {activeTab === 'audit' && <AuditView refreshToken={refreshToken} />}

          {activeTab === 'sandbox' && (
            <ApiSandboxView accounts={accounts} onRefreshAll={loadOverview} />
          )}

          {activeTab === 'docs' && <DocsView />}
        </main>
      </div>

      {/* Modais */}
      <RegisterAccountModal
        open={newAccountOpen}
        onClose={() => setNewAccountOpen(false)}
        onCreated={async (account) => {
          await loadOverview();
          setSelectedAccountId(account.id);
        }}
      />

      <PostTransactionModal
        open={newTransactionOpen}
        accounts={accounts}
        initialAccountId={transactionAccountId}
        onClose={() => setNewTransactionOpen(false)}
        onPosted={async () => {
          await loadOverview();
        }}
      />

      <TransferModal
        open={transferOpen}
        accounts={accounts}
        onClose={() => setTransferOpen(false)}
        onTransferred={async () => {
          await loadOverview();
        }}
      />

      <ReverseTransactionModal
        transaction={reversingTx}
        onClose={() => setReversingTx(null)}
        onReversed={async () => {
          await loadOverview();
        }}
      />
    </div>
  );
}

export default App;
