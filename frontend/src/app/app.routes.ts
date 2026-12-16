import { Routes } from '@angular/router';
import { logadoGuard } from './core/auth';

const telas: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'painel' },
  { path: 'painel', title: 'Painel', loadComponent: () => import('./pages/dashboard').then((m) => m.DashboardPage) },
  { path: 'importar', title: 'Importar', loadComponent: () => import('./pages/importar').then((m) => m.ImportarPage) },
  { path: 'carteira', title: 'Carteira', loadComponent: () => import('./pages/carteira').then((m) => m.CarteiraPage) },
  { path: 'carteira/:ticker', title: 'Ativo', loadComponent: () => import('./pages/ativo').then((m) => m.AtivoPage) },
  { path: 'renda-fixa', title: 'Renda fixa', loadComponent: () => import('./pages/renda-fixa').then((m) => m.RendaFixaPage) },
  { path: 'ir', title: 'Imposto de renda', loadComponent: () => import('./pages/ir').then((m) => m.IrPage) },
  { path: 'simulador', title: 'Simulador', loadComponent: () => import('./pages/simulador').then((m) => m.SimuladorPage) },
  { path: 'laboratorio', title: 'Laboratório', loadComponent: () => import('./pages/laboratorio').then((m) => m.LaboratorioPage) },
  { path: 'laboratorio/:id', title: 'Cenário', loadComponent: () => import('./pages/cenario').then((m) => m.CenarioPage) },
  { path: 'backtest', title: 'Backtest', loadComponent: () => import('./pages/backtests').then((m) => m.BacktestsPage) },
  { path: 'comparador', title: 'Comparador', loadComponent: () => import('./pages/comparador').then((m) => m.ComparadorPage) },
  { path: 'metas', title: 'Metas', loadComponent: () => import('./pages/metas').then((m) => m.MetasPage) },
  { path: 'movimentacoes', title: 'Movimentações', loadComponent: () => import('./pages/movimentacoes').then((m) => m.MovimentacoesPage) },
  { path: 'conta', title: 'Minha conta', loadComponent: () => import('./pages/conta').then((m) => m.ContaPage) },
  { path: '**', redirectTo: 'painel' },
];

export const routes: Routes = [
  { path: 'login', title: 'Entrar', loadComponent: () => import('./pages/login').then((m) => m.LoginPage) },
  // Todas as telas internas exigem sessão quando o servidor pede login (LOGIN_OBRIGATORIO=true)
  { path: '', canActivateChild: [logadoGuard], children: telas },
];
