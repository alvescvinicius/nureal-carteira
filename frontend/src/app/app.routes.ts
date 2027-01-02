import { isDevMode } from '@angular/core';
import { Routes } from '@angular/router';
import { logadoGuard } from './core/auth';

const telas: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
  { path: 'dashboard', title: 'Início', loadComponent: () => import('./pages/dashboard').then((m) => m.DashboardPage) },
  { path: 'importar', title: 'Importar', loadComponent: () => import('./pages/importar').then((m) => m.ImportarPage) },
  { path: 'carteira', title: 'Carteira', loadComponent: () => import('./pages/carteira').then((m) => m.CarteiraPage) },
  { path: 'carteira/:ticker', title: 'Ativo', loadComponent: () => import('./pages/ativo').then((m) => m.AtivoPage) },
  { path: 'ir', title: 'Imposto de renda', loadComponent: () => import('./pages/ir').then((m) => m.IrPage) },
  { path: 'laboratorio', title: 'Laboratório', loadComponent: () => import('./pages/laboratorio').then((m) => m.LaboratorioPage) },
  { path: 'laboratorio/agente', title: 'Agente', loadComponent: () => import('./pages/agente').then((m) => m.AgentePage) },
  { path: 'laboratorio/agente/:id', title: 'Pesquisa', loadComponent: () => import('./pages/pesquisa').then((m) => m.PesquisaPage) },
  { path: 'laboratorio/simulador', title: 'Simulador', loadComponent: () => import('./pages/simulacoes').then((m) => m.SimulacoesPage) },
  { path: 'laboratorio/simulador/nova', title: 'Simulador', loadComponent: () => import('./pages/simulador').then((m) => m.SimuladorPage) },
  // Endereço antigo do Otimizador, que ficava dentro do cenário
  { path: 'laboratorio/:id/otimizador', redirectTo: ({ params }) => `/laboratorio/simulador/nova?cenario=${params['id']}` },
  { path: 'laboratorio/:id/:secao', title: 'Cenário', loadComponent: () => import('./pages/cenario').then((m) => m.CenarioPage) },
  { path: 'laboratorio/:id', title: 'Cenário', loadComponent: () => import('./pages/cenario').then((m) => m.CenarioPage) },
  { path: 'ordens', title: 'Ordens e sinais', loadComponent: () => import('./pages/ordens').then((m) => m.OrdensPage) },
  { path: 'comparador', title: 'Comparador', loadComponent: () => import('./pages/comparador').then((m) => m.ComparadorPage) },
  { path: 'movimentacoes', title: 'Extrato', loadComponent: () => import('./pages/movimentacoes').then((m) => m.MovimentacoesPage) },
  { path: 'conta', title: 'Ajustes', loadComponent: () => import('./pages/conta').then((m) => m.ContaPage) },
  // Catálogo de componentes: só em desenvolvimento (ng serve)
  ...(isDevMode() ? [{ path: 'ui', title: 'Componentes', loadComponent: () => import('./ui/catalogo.page').then((m) => m.CatalogoPage) }] : []),
  { path: '**', redirectTo: 'dashboard' },
];

export const routes: Routes = [
  { path: 'login', title: 'Entrar', loadComponent: () => import('./pages/login').then((m) => m.LoginPage) },
  // Todas as telas internas exigem sessão quando o servidor pede login (LOGIN_OBRIGATORIO=true)
  { path: '', canActivateChild: [logadoGuard], children: telas },
];
