import { signal } from '@angular/core';

/**
 * Se a B3 está em pregão agora, no horário de Brasília, para a tela avisar quando os preços estão parados.
 * Dias sem pregão: fins de semana, feriados nacionais, Carnaval, Sexta-feira Santa, Corpus Christi,
 * Consciência Negra, véspera de Natal e último dia do ano (calendário divulgado pela B3).
 * Horário do pregão regular de ações: 10h às 17h quando os EUA estão no horário de verão, 10h às 18h no resto do ano.
 */

export interface EstadoPregao {
  aberto: boolean;
  /** Texto curto para a tela: 'B3 aberta', 'B3 fechada · sábado', 'B3 abre às 10h'… */
  rotulo: string;
  /** Frase com o porquê e de quando são os preços. */
  detalhe: string;
}

const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

const iso = (d: Date) => d.toISOString().slice(0, 10);
const somarDias = (data: string, n: number) => iso(new Date(Date.parse(data) + n * 86_400_000));
const diaSemana = (data: string) => new Date(Date.parse(data)).getUTCDay();
const br = (data: string) => `${data.slice(8, 10)}/${data.slice(5, 7)}`;

/** Domingo de Páscoa (algoritmo de Meeus/Butcher). */
function pascoa(ano: number): string {
  const a = ano % 19, b = Math.floor(ano / 100), c = ano % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
  return `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

const cache = new Map<number, Map<string, string>>();
/** Dias sem pregão do ano que caem em dia de semana, com o nome do feriado. */
export function feriadosB3(ano: number): Map<string, string> {
  const pronto = cache.get(ano);
  if (pronto) return pronto;
  const p = pascoa(ano);
  const fixos: [string, string][] = [
    ['01-01', 'Ano Novo'], ['04-21', 'Tiradentes'], ['05-01', 'Dia do Trabalho'], ['09-07', 'Independência'],
    ['10-12', 'Nossa Senhora Aparecida'], ['11-02', 'Finados'], ['11-15', 'Proclamação da República'],
    ['11-20', 'Consciência Negra'], ['12-24', 'véspera de Natal'], ['12-25', 'Natal'], ['12-31', 'último dia do ano'],
  ];
  const m = new Map<string, string>([
    [somarDias(p, -48), 'Carnaval'], [somarDias(p, -47), 'Carnaval'], [somarDias(p, -2), 'Sexta-feira Santa'], [somarDias(p, 60), 'Corpus Christi'],
    ...fixos.map(([md, nome]) => [`${ano}-${md}`, nome] as [string, string]),
  ]);
  cache.set(ano, m);
  return m;
}

export function ehDiaDePregao(data: string): boolean {
  const dow = diaSemana(data);
  return dow !== 0 && dow !== 6 && !feriadosB3(Number(data.slice(0, 4))).has(data);
}

function pregaoAnterior(data: string): string {
  let d = somarDias(data, -1);
  while (!ehDiaDePregao(d)) d = somarDias(d, -1);
  return d;
}

function proximoPregao(data: string): string {
  let d = somarDias(data, 1);
  while (!ehDiaDePregao(d)) d = somarDias(d, 1);
  return d;
}

/** Horário de verão dos EUA: do 2º domingo de março ao 1º domingo de novembro. */
function veraoEua(data: string): boolean {
  const ano = Number(data.slice(0, 4));
  const domingo = (mes: string, n: number) => {
    let d = `${ano}-${mes}-01`;
    while (diaSemana(d) !== 0) d = somarDias(d, 1);
    return somarDias(d, 7 * (n - 1));
  };
  return data >= domingo('03', 2) && data < domingo('11', 1);
}

/** Data e minutos do dia no horário de Brasília. */
function agoraEmBrasilia(agora: Date): { data: string; minutos: number } {
  const partes = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(agora).map((p) => [p.type, p.value]),
  );
  return { data: `${partes['year']}-${partes['month']}-${partes['day']}`, minutos: Number(partes['hour']) * 60 + Number(partes['minute']) };
}

/** 'de ontem' ou 'de sexta (18/12)'. */
const deDia = (data: string, hoje: string) => (data === somarDias(hoje, -1) ? 'de ontem' : `de ${DIAS[diaSemana(data)]} (${br(data)})`);

export function estadoPregao(agora = new Date()): EstadoPregao {
  const { data: hoje, minutos } = agoraEmBrasilia(agora);
  const abre = 10 * 60;
  const fecha = (veraoEua(hoje) ? 17 : 18) * 60;
  const proximo = proximoPregao(hoje);
  const proxTxt = proximo === somarDias(hoje, 1) ? 'amanhã às 10h' : `${DIAS[diaSemana(proximo)]} (${br(proximo)}) às 10h`;

  if (!ehDiaDePregao(hoje)) {
    const anterior = pregaoAnterior(hoje);
    const motivo = feriadosB3(Number(hoje.slice(0, 4))).get(hoje) ?? DIAS[diaSemana(hoje)];
    return { aberto: false, rotulo: `B3 fechada · ${motivo}`, detalhe: `Sem pregão hoje (${motivo}). Os preços são do fechamento ${deDia(anterior, hoje)} e só mudam quando a bolsa abrir, ${proxTxt}.` };
  }
  if (minutos < abre) {
    const anterior = pregaoAnterior(hoje);
    return { aberto: false, rotulo: 'B3 abre às 10h', detalhe: `O pregão ainda não começou. Os preços são do fechamento ${deDia(anterior, hoje)} e voltam a mudar às 10h.` };
  }
  if (minutos >= fecha) {
    return { aberto: false, rotulo: 'B3 fechada · pregão encerrado', detalhe: `O pregão de hoje terminou às ${fecha / 60}h. Os preços são do fechamento de hoje e voltam a mudar ${proxTxt}.` };
  }
  return { aberto: true, rotulo: 'B3 aberta', detalhe: `Pregão em andamento até as ${fecha / 60}h. Os preços mudam a cada busca de cotações.` };
}

/** Estado do pregão para as telas, revisto a cada minuto. */
export const pregao = signal(estadoPregao(), { equal: (a, b) => a.rotulo === b.rotulo && a.detalhe === b.detalhe });
if (typeof window !== 'undefined') setInterval(() => pregao.set(estadoPregao()), 60_000);
