import { useState } from "react";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";

interface Props {
  oficial: string;
  folio: string;
  falta: string;
  lugar: string;
  horas: Record<string, string>;
  narrativa: string;
}

const TEMPLATE_ENDPOINT = "/iph-infracciones-administrativas.pdf";

function normalizarTexto(value: string): string {
  return value
    .normalize("NFC")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[–—−]/g, "-")
    .replace(/…/g, "...")
    .replace(/[•·]/g, "-")
    .replace(/\r\n?/g, "\n");
}

export function limpiarPendientesIph(valor: string): string {
  return valor
    .replace(/(\.?)\s*(\[[^\[\]]*\])([ \t]*\.)?([ \t]*)/g, (completo, puntoAnterior, nota, puntoPosterior, espacioPosterior, posicion, original) => {
      const contenido = nota.slice(1, -1).trim();
      const esPendiente = /^(?:pendientes?|confirmar|aclarar|verificar)\b|:\s*pendientes?\b|\s[—–-]\s*pendientes?\b/i.test(contenido);
      if (!esPendiente) return completo;
      if (puntoAnterior) return "." + espacioPosterior;
      if (puntoPosterior) {
        const anterior = original.slice(0, posicion);
        if (!anterior.trimEnd().endsWith(".")) return "." + espacioPosterior;
        if (/\s$/.test(anterior)) return "";
      }
      return espacioPosterior || (completo.startsWith(" ") ? " " : "");
    })
    .replace(/\[\s*(?:pendientes?|confirmar|aclarar|verificar)\b[^\]\n]*$/gim, "")
    .replace(/(?:^|\n)\s*(?:pendientes? por precisar\b|nota final:\s*existen inconsistencias)[^\n]*/gi, "")
    .replace(/^[ \t]*\.(?=\s|$)/gm, "")
    .trim();
}

const prefijoGradoIph = /^(?:(?:pol(?:ic[ií]a)?\.?\s+(tercer[oa]|segund[oa]|primer[oa]|[123](?:\s*[°ºªo])?))(?![\p{L}\d])|(suboficial|oficial)\b)/iu;

export function separarGradoIph(valor: string): { nombre: string; grado: string } {
  const texto = valor.trim();
  const rango = texto.match(prefijoGradoIph);
  if (rango) {
    const nivel = rango[1]?.trim().toLowerCase();
    const grado = nivel
      ? /^(?:1|primer)/.test(nivel) ? "Policía Primero"
        : /^(?:2|segund)/.test(nivel) ? "Policía Segundo" : "Policía Tercero"
      : /^suboficial$/i.test(rango[2]) ? "Suboficial" : "Oficial";
    return { nombre: texto.slice(rango[0].length).replace(/^[\s,.:]+/, ""), grado };
  }
  const policia = /^(?:pol(?:ic[ií]a)?\.?|agente)(?:\s+de academia)?(?:\s+|$)/i.exec(texto);
  return policia ? { nombre: texto.slice(policia[0].length), grado: "Policía de academia" } : { nombre: texto, grado: "" };
}

function splitTime(value?: string): { hours: string; minutes: string } | null {
  if (!value) return null;
  const match = value.trim().match(/(?:^|\D)([01]?\d|2[0-3]):([0-5]\d)(?:\D|$)/);
  return match ? { hours: match[1].padStart(2, "0"), minutes: match[2] } : null;
}

function wordWrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const output: string[] = [];
  for (const paragraph of normalizarTexto(text).split("\n")) {
    if (!paragraph.trim()) {
      output.push("");
      continue;
    }

    let line = "";
    for (const word of paragraph.trim().split(/\s+/)) {
      const candidate = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= width) {
        line = candidate;
        continue;
      }

      if (line) output.push(line);
      if (font.widthOfTextAtSize(word, size) <= width) {
        line = word;
        continue;
      }

      // Split unusually long tokens rather than clipping them at the right edge.
      let fragment = "";
      for (const char of word) {
        if (fragment && font.widthOfTextAtSize(fragment + char, size) > width) {
          output.push(fragment);
          fragment = char;
        } else {
          fragment += char;
        }
      }
      line = fragment;
    }
    if (line) output.push(line);
  }
  return output;
}

function drawTime(
  page: PDFPage,
  value: string | undefined,
  xHours: number,
  xMinutes: number,
  y: number,
  font: PDFFont,
) {
  const time = splitTime(value);
  if (!time) return;
  const options = { y, size: 7.3, font, color: rgb(0.05, 0.05, 0.05) };
  page.drawText(time.hours, { ...options, x: xHours });
  page.drawText(time.minutes, { ...options, x: xMinutes });
}

const MESES = "enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre".split(" ");

function splitDate(value?: string): string | null {
  if (!value) return null;
  const numerica = value.match(/(?:^|\D)(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:\D|$)/);
  const escrita = value.toLowerCase().match(/\b(\d{1,2})\s+de\s+([a-z]+)\s+del?\s+(\d{4})\b/);
  const dia = Number(numerica?.[1] ?? escrita?.[1]);
  const mes = numerica ? Number(numerica[2]) : MESES.indexOf(escrita?.[2] ?? "") + 1;
  const anio = numerica?.[3] ?? escrita?.[3];
  if (!anio) return null;
  const fecha = new Date(Number(anio), mes - 1, dia);
  if (fecha.getFullYear() !== Number(anio) || fecha.getMonth() !== mes - 1 || fecha.getDate() !== dia) return null;
  return String(dia).padStart(2, "0") + String(mes).padStart(2, "0") + anio;
}

function drawDate(
  page: PDFPage,
  value: string | undefined,
  x: number,
  y: number,
  spacing: number,
  font: PDFFont,
) {
  const digits = splitDate(value);
  if (!digits) return;
  [...digits].forEach((digit, index) => {
    page.drawText(digit, {
      x: x + index * spacing, y, size: 6.8, font,
      color: rgb(0.05, 0.05, 0.05),
    });
  });
}

function dibujarNumeroExterior(page: PDFPage, numero: string, primerCentro: number, y: number, font: PDFFont) {
  const size = 6.8;
  [...numero].slice(0, 5).forEach((caracter, index) => {
    const centro = primerCentro + index * 12;
    const x = centro - font.widthOfTextAtSize(caracter, size) / 2;
    page.drawText(caracter, { x, y, size, font, color: rgb(0.05, 0.05, 0.05) });
  });
}

function marcar(page: PDFPage, x: number, y: number, font: PDFFont) {
  page.drawText("X", { x, y, size: 7.2, font, color: rgb(0.05, 0.05, 0.05) });
}

function limitarRenglones(lines: string[], limite: number, font: PDFFont, size: number, width: number, sufijo = "...") {
  if (lines.length <= limite) return lines;
  const visibles = lines.slice(0, limite);
  let ultima = visibles[limite - 1].trimEnd();
  while (ultima && font.widthOfTextAtSize(ultima + sufijo, size) > width) {
    ultima = ultima.slice(0, -1).trimEnd();
  }
  visibles[limite - 1] = ultima + sufijo;
  return visibles;
}

function drawWrappedValue(
  page: PDFPage,
  value: string,
  font: PDFFont,
  options: { x: number; y: number; width: number; maxLines: number; fontSize: number; lineHeight: number },
) {
  if (!value.trim()) return;
  let size = options.fontSize;
  let lines = wordWrap(value, font, size, options.width);
  while (lines.length > options.maxLines && size > 5.5) {
    size = Math.max(5.5, size - 0.3);
    lines = wordWrap(value, font, size, options.width);
  }
  lines = limitarRenglones(lines, options.maxLines, font, size, options.width);
  lines.forEach((line, index) => {
    if (!line) return;
    page.drawText(line, {
      x: options.x,
      y: options.y - index * options.lineHeight,
      size,
      font,
      color: rgb(0.05, 0.05, 0.05),
    });
  });
}

function drawNarrativa(pdf: PDFDocument, page: PDFPage, narrativa: string, font: PDFFont) {
  if (!narrativa.trim()) return;

  const x = 32;
  const maxWidth = page.getWidth() - 70;
  // Líneas de la plantilla municipal, medidas desde el borde inferior del PDF.
  const baselines = [490.9, 475.1, 458.6, 442.2, 426.4, 409.9, 393.5, 377, 361.3, 344.8, 328.3, 312.6, 296.1,
    279.7, 266.6, 253.6, 240.6, 224.8, 211.8, 196, 183, 169.9, 156.9, 140.5, 127.4, 111.7];
  let chosen: { size: number; lines: string[] } | undefined;

  for (let size = 8.1; size >= 6.1; size -= 0.4) {
    const lines = wordWrap(narrativa, font, size, maxWidth);
    if (lines.length <= baselines.length) {
      chosen = { size, lines };
      break;
    }
  }

  if (!chosen) {
    const size = 6.1;
    const lines = wordWrap(narrativa, font, size, maxWidth);
    const visibles = limitarRenglones(lines, baselines.length, font, size, maxWidth, " ... (continúa en anexo)");
    chosen = { size, lines: visibles };
    const anexo = wordWrap(narrativa, font, 10, 516);
    for (let i = 0; i < anexo.length; i += 48) {
      const pagina = pdf.addPage([612, 792]);
      pagina.drawText("Anexo - narrativa completa del IPH", { x: 48, y: 746, size: 14, font });
      anexo.slice(i, i + 48).forEach((linea, fila) => {
        if (linea) pagina.drawText(linea, { x: 48, y: 717 - fila * 14, size: 10, font });
      });
    }
  }

  chosen.lines.forEach((line, index) => {
    if (!line) return;
    page.drawText(line, {
      x,
      y: baselines[index],
      size: chosen!.size,
      font,
      color: rgb(0.05, 0.05, 0.05),
    });
  });
}


/**
 * Extrae únicamente frases expresamente presentes en la narrativa.
 * No determina lesiones, atención médica ni otros hechos que no estén escritos.
 */
export function extraerDatosUsoFuerza(narrativa: string): { resistencia: string; descripcion: string; detencion: boolean; fuerzaFisica: boolean } {
  const frases = normalizarTexto(narrativa)
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .map((frase) => frase.trim())
    .filter(Boolean);

  const hechos = frases.flatMap((frase) => frase.split(/[,;]|\b(?:pero|sin embargo)\b/i))
    .filter((frase) => !/\bno\s+(?:se\s+)?(?:hubo|hab[ií]a|fue|fueron|realiz[oó]|efectu[oó]|procedi[oó]|detuv\w*|deten\w*)\b|\bsin\s+(?:realizar\s+)?detenci[oó]n\b|\b(?:no|ni)\s+(?:se\s+)?(?:utiliz\w*|aplic\w*|coloc\w*|emple\w*|us[oó]|hizo uso)\b/i.test(frase));
  const detencion = hechos.some((frase) => /\b(?:detenci[oó]n|detenid[oa]s?|detuv(?:e|o|imos|ieron)|se procedi[oó] a detener)\b/i.test(frase));
  const fuerzaFisica = hechos.some((frase) => /\b(?:control f[ií]sico|sujeci[oó]n|candados? de mano|esposas|inmovilizaci[oó]n|uso de la fuerza|t[eé]cnica de control|reducci[oó]n f[ií]sica)\b/i.test(frase));

  // Rescata únicamente hechos relacionados con resistencia o conducta de la persona
  // que estén expresamente narrados; una agresión verbal no se convierte por sí sola
  // en resistencia física ni justifica inferir un nivel de fuerza.
  const resistencia = frases
    .filter((frase) => /resisten|se neg[oó] a (?:obedecer|seguir|acatar)|no (?:obedeci[oó]|acat[oó])|desobedeci[oó]|insult[oó]|insultos?|agresi[oó]n|agresiv[oa]s?|conductas? verbales? agresivas?|palabras ofensivas|se opuso|forceje|intent[oó] evadir|golpes?|patadas?|pu[nñ]etazos?|arma blanca|amenaz[oó]|empuj(?:[oó]|ando|[áa]ndome|[áa]ndole|[áa]ndolo|[áa]ndola)|empujones?|escupi[oó]|escupitajos?|agredi[oó]|intent[oó] golpear|intent[oó] huir|se resisti[oó]|jalone[oó]/i.test(frase))
    .map((frase) => {
      // Conservar íntegra la conducta descrita y recortar únicamente
      // los antecedentes cuando la oración empieza con el arribo.
      if (/arrib[eé]/i.test(frase)) {
        const inicioConducta = frase.search(/(?:La persona comenz[oó]|La persona obedeci[oó]|El masculino me empuj[oó]|se neg[oó] a obedecer)/i);
        return inicioConducta >= 0 ? frase.slice(inicioConducta).trim() : "";
      }
      return frase;
    })
    .filter(Boolean)
    // En la pregunta sobre resistencia debe describirse la conducta del detenido.
    // La técnica aplicada por el policía se conserva en el siguiente recuadro.
    .map((frase) => frase.replace(/,?\s*por lo que apliqu[eé][^.]*?(?=\.|$)/i, "").replace(/\s+\./g, ".").trim())
    .join(" ");

  // Se conserva lo que la narrativa diga expresamente sobre técnicas/medios empleados.
  const descripcionExpresa = frases
    .flatMap((frase) => frase.split(/\s+(?:y (?:es|fue) abordad[oa]|para su traslado|para ser remisionad[oa])\b/i))
    .map((frase) => frase.replace(/^.*?\b(?:son colocados|se colocaron|se le colocaron)\s+(?:los\s+)?(candados? de mano[^.;,]*).*$/i, "Se colocaron $1.").trim())
    .map((frase) => frase.replace(/\s*(?:,?\s+y\s+)?(?:no|ni)\s+(?:se\s+)?(?:utiliz\w*|aplic\w*|coloc\w*|emple\w*|us[oó]|hizo uso)[^,;.]*|\bsin\s+(?:uso de la fuerza|esposas|candados? de mano)\b/gi, "").trim())
    .filter((frase) => /\p{L}/u.test(frase))
    .filter((frase) => /comandos? verbales?|instrucciones? verbales?|uso de la fuerza|utilizando la fuerza|fuerza estrictamente necesaria|candados? de mano|esposas|control(?:ar)? f[ií]sic|t[eé]cnica de control|sujeci[oó]n|inmovilizaci[oó]n|bast[oó]n policial|bast[oó]n pr-?24|gas pimienta|aerosol|dispositivo el[eé]ctrico|taser|arma de fuego|defensa policial|llave de control|reducci[oó]n f[ií]sica|esposamiento|aseguramiento f[ií]sico/i.test(frase))
    .join(" ");

  // Presencia y verbalización son componentes generales de una intervención
  // policial con uso legítimo de la fuerza, pero no se inventan maniobras físicas.
  // Sólo se añaden cuando el relato identifica una actuación policial de fuerza.
  const hayActuacion = detencion || fuerzaFisica;
  const descripcion = [
    hayActuacion && !/presencia policial/i.test(descripcionExpresa) ? "Presencia policial." : "",
    hayActuacion ? "Comandos verbales." : "",
    descripcionExpresa,
  ].filter(Boolean).join(" ").trim();

  return { resistencia, descripcion, detencion, fuerzaFisica };
}

function dibujarTextoAjustado(
  page: PDFPage,
  value: string,
  font: PDFFont,
  area: { x: number; topY: number; width: number; bottomY: number; maxSize: number; minSize: number },
) {
  if (!value.trim()) return;
  const availableHeight = area.topY - area.bottomY;
  for (let size = area.maxSize; size >= area.minSize; size -= 0.25) {
    const lineHeight = size * 1.35;
    const lines = wordWrap(value, font, size, area.width);
    const minSize = size - 0.25 < area.minSize;
    if (lines.length * lineHeight <= availableHeight || minSize) {
      limitarRenglones(lines, Math.floor(availableHeight / lineHeight), font, size, area.width).forEach((line, index) => {
        if (!line) return;
        page.drawText(line, {
          x: area.x,
          y: area.topY - size - index * lineHeight,
          size,
          font,
          color: rgb(0.05, 0.05, 0.05),
        });
      });
      return;
    }
  }
}

function dibujarUsoFuerza(page: PDFPage, narrativa: string, font: PDFFont) {
  const datos = extraerDatosUsoFuerza(narrativa);
  // Apartado 5.1: cada texto se limita al recuadro impreso del formato oficial.
  dibujarTextoAjustado(page, datos.resistencia, font, {
    x: 39, topY: 708, bottomY: 679, width: page.getWidth() - 90, maxSize: 6.4, minSize: 4.4,
  });
  dibujarTextoAjustado(page, datos.descripcion, font, {
    x: 39, topY: 608, bottomY: 563, width: page.getWidth() - 90, maxSize: 6.4, minSize: 4.4,
  });

  // Atribuir la ausencia de lesiones únicamente al sujeto de la misma declaración.
  const ausenciaLesiones = [...narrativa.matchAll(/\bno\s+(?:se\s+)?(?:observaron|reportaron|presentaron)\s+lesiones(?:\s+visibles)?\s+(?:en|a)\s+([^.!?;\n]+)/gi)]
    .map((coincidencia) => coincidencia[1]);
  if (ausenciaLesiones.some((sujetos) => /\b(?:oficial|polic[ií]a|agente|autoridad)(?:es)?\b/i.test(sujetos))) {
    marcar(page, 274, 526, font);
  }
  if (ausenciaLesiones.some((sujetos) => /\b(?:persona\s+detenida|detenid[oa]s?|ciudadan[oa]s?)\b/i.test(sujetos))) {
    marcar(page, 530, 526, font);
  }
  if (/\bno\s+(?:fue|result[oó])\s+necesaria\s+(?:la\s+)?asistencia\s+m[eé]dica\b/i.test(narrativa)) {
    marcar(page, 370, 511, font);
  }

  // Marcar "Detención(es)" cuando la narrativa menciona expresamente una detención.
  // La descripción general consigna comandos verbales y candados de mano conforme a la regla acordada;
  // no se marcan lesiones ni atención médica sin datos expresos.
  // Presencia policial y comandos verbales forman parte de la intervención documentada.
  // No se infiere fuerza física ni maniobras adicionales.
  if (datos.detencion && datos.descripcion) {
    page.drawText("X", {
      x: 251,
      y: 555,
      size: 7.2,
      font,
      color: rgb(0.05, 0.05, 0.05),
    });
  }
}

/**
 * Recupera datos sólo cuando la narrativa los identifica de forma explícita.
 * Evita inferir domicilios, infracciones u horarios a partir de frases ambiguas.
 */
export function extraerCamposNarrativa(narrativa: string): {
  falta: string;
  lugar: string;
  nombreOficial: string;
  gradoOficial: string;
  conocimientoReporte: string;
  unidadPolicial: string;
  calle: string;
  cruce: string;
  colonia: string;
  municipio: string;
  entidad: string;
  latitud: string;
  longitud: string;
  numeroExterior: string;
  numeroInterior: string;
  codigoPostal: string;
  entreCalle: string;
  yCalle: string;
  fechaConocimiento: string;
  fechaArribo: string;
  fechaDetencion: string;
  tipoConocimiento: "llamada" | "presencia" | "queja" | "otro" | "";
  tipoLugar: "hogar" | "viaPublica" | "transporte" | "taxi" | "metro" | "otro" | "";
  nombreDetenido: string;
  aliasDetenido: string;
  sexoDetenido: string;
  fechaNacimientoDetenido: string;
  nacionalidadDetenido: string;
  curpDetenido: string;
  domicilioDetenido: string;
  lugarDetencion: string;
  detencionEnLugarDeHechos: boolean;
  documentoDetenido: string;
  autoridadEntrega: string;
  fechaEntrega: string;
  horaEntrega: string;
  policiaEntrega: string;
  autoridadRecibe: string;
  horas: Record<string, string>;
} {
  const texto = normalizarTexto(limpiarPendientesIph(narrativa));
  const plano = texto.replace(/\s+/g, " ").trim();
  const obtener = (etiquetas: string): string => {
    const re = new RegExp("(?:^|[\\n;|])\\s*(?:" + etiquetas + ")\\s*[:=—-]\\s*([^\\n;|]+)", "i");
    return texto.match(re)?.[1]?.trim() ?? "";
  };
  const grupo = (re: RegExp): string => plano.match(re)?.[1]?.trim() ?? "";
  const horas: Record<string, string> = {};
  const conocimiento = obtener("hora(?: de)? conocimiento|conocimiento") || grupo(/(?:recibi[oó]|recibimos|recib[ií])\s+a\s+las\s+([0-2]?\d:[0-5]\d)\s+horas?[^.]{0,120}(?:evento|reporte|llamada|aviso)/i) || grupo(/(?:a las|siendo las)\s+([0-2]?\d:[0-5]\d)\s+horas?[^.]{0,100}(?:reporte|llamada|tableta|radio)/i) || grupo(/(?:a las|siendo las)\s+([0-2]?\d:[0-5]\d)\s+horas?[^.]{0,120}(?:se recibi[oó]|recibimos|recib[ií])[^.]{0,80}(?:reporte|llamada|aviso)/i) || grupo(/(?:observ[eé]|observamos|observ[oó]|me percat[eé])\s+directamente\s+(?:a las|siendo las)\s+([0-2]?\d:[0-5]\d)\b/i) || grupo(/(?:a las|siendo las)\s+([0-2]?\d:[0-5]\d)\s+horas?\s*(?:,\s*)?(?:observ[eé]|observamos|observ[oó]|me percat[eé])\s+directamente/i);
  const llegada = obtener("hora(?: de)? llegada|llegada al lugar") || grupo(/(?:arrib[eé]|lleg[uó]|arribo)\s+(?:al lugar\s+)?(?:a\s+las\s+)?([0-2]?\d:[0-5]\d)\s+horas?/i) || grupo(/(?:a las|siendo las)\s+([0-2]?\d:[0-5]\d)\s+horas?\s+(?:arrib[eé]|lleg[uó]|arribo)/i);
  const detencion = obtener("hora(?: de)? detenci[oó]n|detenci[oó]n") || grupo(/(?:la\s+)?detenci[oó]n\s+(?:se\s+realiz[oó]\s+)?(?:fue\s+)?a\s+las\s+([0-2]?\d:[0-5]\d)\s+horas?/i) || grupo(/(?:siendo las|a las)\s+([0-2]?\d:[0-5]\d)\s+horas?[^.]{0,120}(?:detenci[oó]n|detuvo|detener)/i);
  if (splitTime(conocimiento)) horas.conocimiento = conocimiento;
  if (splitTime(llegada)) horas.llegada = llegada;
  if (splitTime(detencion)) horas.detencion = detencion;

  const reporte = grupo(/(?:se recibi[oó]|recibimos|recib[ií])[^.]{0,180}?(?:reporte|llamada|aviso)\s+(?:por|de)\s+([^.;]+)/i);
  const consumo = grupo(/(?:observ[eé]|observamos|se detect[oó])[^.]{0,100}?(persona[^.]{0,160}?(?:consumiendo|ingiriendo)[^.]+)/i);
  const hechoReportado = grupo(/\b(?:se reportaba|se report[oó]|reportaron|reporte\s+(?:(?:por|del)\s+911)[^.;]{0,90}?sobre)\s+(?:que\s+|a\s+)?([^.;]+?)(?=\s+(?:sobre|en)\s+(?:la\s+)?(?:calle|avenida|colonia|v[ií]a p[uú]blica)\b|[.;]|$)/i);
  const hechoObservado = grupo(/\b(?:observ[eé]|observamos|observ[oó])\s+directamente\s+(?:a las\s+[0-2]?\d:[0-5]\d\s+horas?\s+)?(?:a\s+)?((?:una persona|un masculino|una femenina)\s+[^.;]+?)(?=\s+(?:sobre|en)\s+(?:la\s+)?(?:calle|avenida|colonia|v[ií]a p[uú]blica)\b|[.;]|$)/i);
  const falta = obtener("probable infracci[oó]n|falta administrativa|infracci[oó]n") || hechoReportado || reporte || consumo || hechoObservado;
  const referenciaOficial = obtener("polic[ií]a responsable|nombre del oficial") ||
    grupo(/\b(?:el suscrito|la suscrita)\s*,?\s*((?:pol(?:ic[ií]a)?\.?|suboficial|oficial)\s+[^,;\n]+?)(?=\s*,|\s+(?:adscrit[oa]|a bordo)\b|[.;]|$)/iu);
  const { nombre: nombreOficial, grado: gradoOficial } = separarGradoIph(referenciaOficial);


  const lugarEtiquetado = obtener("lugar de los hechos|ubicaci[oó]n|domicilio de los hechos");
  const textoUbicacion = lugarEtiquetado || plano.replace(/\b(?:con domicilio|domiciliad[oa]s?\s+en|domicilio\s+(?:de la persona detenida|del detenido|particular))\b[^.;]*/gi, "");
  const planoUbicacion = textoUbicacion.replace(/\s+/g, " ").trim();
  const grupoUbicacion = (re: RegExp): string => planoUbicacion.match(re)?.[1]?.trim() ?? "";
  const limpiarUbicacion = (valor: string) => valor.split(/\s+(?:(?:una servidora|un servidor|el suscrito|la suscrita|se percata|se percat[oó]|me percat[eé]|observ[eé]|observamos|por lo cual|por lo que|donde|mientras|para su traslado)\b)/i)[0].trim();
  const cruce = limpiarUbicacion(grupoUbicacion(/(?:intersecci[oó]n|cruce)\s+de\s+([^,.;]+?)(?=\s+(?:de la colonia|colonia|col\.)|[,.;]|$)/i));
  const partesCruce = cruce.match(/^(.+?)\s+(?:y|con)\s+(.+)$/i);
  const calleCompleta = limpiarUbicacion(grupoUbicacion(/\b((?:calles?|avenida|av\.?|boulevard|blvd\.?|carretera)\s+[^,.;]{1,100}?)(?=\s+(?:de la colonia|colonia|col\.?(?:\s|$))|[,.;]|$)/i));
  const partesCalle = calleCompleta.match(/^(.+?)\s+(?:cruce con|esquina con|y)\s+(.+)$/i);
  const calle = (partesCruce?.[1] || partesCalle?.[1] || calleCompleta).replace(/^calles\s+/i, "Calle ");
  const transversalCruce = partesCruce?.[2] || partesCalle?.[2] || "";
  const colonia = limpiarUbicacion(grupoUbicacion(/\bcol(?:onia)?\.?\s+([^,.;]+?)(?=,|\s+(?:municipio|Chihuahua)|[.;]|$)/i));
  const ubicacionMunicipal = /(?:,\s*|\bmunicipio de\s+)Chihuahua\b/i.test(planoUbicacion.split(/\b(?:reglamento|comandancia|juzgado|fiscal[ií]a)\b/i)[0]);
  const municipio = ubicacionMunicipal ? "Chihuahua" :
    limpiarUbicacion(grupoUbicacion(/(?:,|^|\bcolonia\s+[^,.;]+?,)\s*municipio de\s+([^,.;]+)/i));
  const entidad = obtener("entidad federativa|estado") || (ubicacionMunicipal ? "Chihuahua" : "");
  const latitud = grupoUbicacion(/latitud\s*[:=]?\s*(-?\d{1,2}\.\d+)/i);
  const longitud = grupoUbicacion(/longitud\s*[:=]?\s*(-?\d{1,3}\.\d+)/i);
  const numeroExterior = obtener("n[uú]mero exterior|no\\.? exterior") || grupoUbicacion(/(?:n[uú]mero|no\.?)\s+ext\.?\s*[:#-]?\s*(\d+[a-zA-Z]?)/i) || grupoUbicacion(/(?:calle|avenida|av\.?|boulevard|blvd\.?|carretera)\s+[^,;]{2,80}\s+(\d+[a-zA-Z]?)\s*(?=,|\bcolonia\b|$)/i);
  const numeroInterior = obtener("n[uú]mero interior|no\\.? interior") || grupoUbicacion(/(?:n[uú]mero|no\.?)\s+int\.?\s*[:#-]?\s*([a-zA-Z0-9-]+)/i);
  const codigoPostal = obtener("c[oó]digo postal|C\\.?P\\.?") || grupoUbicacion(/(?:c[oó]digo postal|C\.?P\.?)[\s:#-]*(\d{5})/i);
  const entreCalle = obtener("entre calle|entre calles") || grupoUbicacion(/entre calles?\s+([^,.;]+?)(?=\s+y calle|,|[.;]|$)/i);
  const yCalle = obtener("y calle") || grupoUbicacion(/\by calle\s+([^,.;]+)/i);
  const fechaNumerica = grupo(/(?:fecha(?: de los hechos)?|el d[ií]a|d[ií]a)\s*[:,-]?\s*(\d{1,2}[/-]\d{1,2}[/-]\d{4})/i)
    || grupo(/\b(?:recibi[oó]|recibimos|recib[ií]|se recibi[oó])\s+(?:a las|siendo las)\s+[0-2]?\d:[0-5]\d\s+horas?\s+(?:del|de fecha)\s+(\d{1,2}[/-]\d{1,2}[/-]\d{4})\b(?=[^.;]{0,100}\b(?:reporte|evento|aviso|llamada)\b)/i);
  const meses: Record<string, string> = { enero: "01", febrero: "02", marzo: "03", abril: "04", mayo: "05", junio: "06", julio: "07", agosto: "08", septiembre: "09", octubre: "10", noviembre: "11", diciembre: "12" };
  const fechaEscrita = plano.match(/(?:\bfecha(?: de los hechos)?\s+|\bel d[ií]a\s+|(?:^|[.;]\s*)el\s+)(\d{1,2})\s+de\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\s+del?\s+(\d{4})\b/i);
  const fechaGeneral = fechaNumerica || (fechaEscrita ? `${fechaEscrita[1]}/${meses[fechaEscrita[2].toLowerCase()]}/${fechaEscrita[3]}` : "");
  const fechaConocimiento = obtener("fecha de conocimiento|fecha del reporte") || fechaGeneral;
  const fechaArribo = obtener("fecha de arribo|fecha de llegada") || fechaGeneral;
  const fechaDetencion = obtener("fecha de detenci[oó]n") || (horas.detencion ? fechaGeneral : "");
  const unidadPolicial = obtener("n[uú]mero de unidad|unidad policial|unidad|patrulla") || grupo(/(?:unidad|patrulla)\s*(?:n[uú]mero|n[uú]m\.?|no\.?|#)?\s*[:#-]?\s*([A-Z0-9-]{2,12})\b/i) || grupo(/\ba\s+bordo\s+de\s+la\s+unidad\s+([A-Z0-9-]{2,12})\b/i);
  const tipoConocimiento: "llamada" | "presencia" | "queja" | "otro" | "" =
    /(?:llamada(?:\s+(?:de emergencia|al\s*911))?|reporte\s+(?:por|a trav[eé]s de|en|a)\s+(?:radio|tableta|tel[eé]fono)|(?:evento|reporte|aviso)[^.;]{0,65}(?:tableta|911)|(?:tableta|911)[^.;]{0,65}(?:evento|reporte|aviso)|por (?:radio|tableta|tel[eé]fono)[^.;]{0,40}reporte|cabina|911)/i.test(plano) ? "llamada" :
    /(?:presencia directa|observaci[oó]n directa|observ[eé] directamente|se percat[oó] directamente|(?:se percata|me percat[eé]|observ[eé]|observamos)\s+(?:a unos? \d+ metros de\s+|a\s+)?(?:un masculino|una femenina|una persona|un hombre|una mujer)\b)/i.test(plano) ? "presencia" :
    /(?:queja|denuncia de una persona|se acerc[oó] un ciudadano)/i.test(plano) ? "queja" : "";
  const tipoLugar: "hogar" | "viaPublica" | "transporte" | "taxi" | "metro" | "otro" | "" =
    /\b(?:v[ií]a p[uú]blica|calle p[uú]blica|acera|banqueta)\b/i.test(plano) ? "viaPublica" :
    /\btaxi\b/i.test(plano) ? "taxi" :
    /\bmetro\b/i.test(plano) ? "metro" :
    /\b(?:transporte p[uú]blico|cami[oó]n|microb[uú]s|combi)\b/i.test(plano) ? "transporte" :
    /\b(?:domicilio particular|casa habitaci[oó]n|hogar)\b/i.test(plano) ? "hogar" : "";
  const nombreDetenido = obtener("nombre de la persona detenida|nombre completo del detenido|nombre del detenido|persona detenida") || grupo(/(?:quien dijo llamarse|dijo llamarse|manifest[oó] llamarse|se identific[oó] como|quien responde al nombre de)\s+([^,.;]+?)(?=\s+(?:de sexo|de nacionalidad|nacionalidad|nacid[oa]|con domicilio|conocido como|alias|de \d+ a[nñ]os)|[,.;]|$)/i);
  const aliasDetenido = obtener("alias|apodo") || grupo(/(?:alias|apodad[oa] como|conocid[oa] como)\s+([^,.;]+)/i);
  const sexoDetenido = obtener("sexo de la persona detenida|sexo") || grupo(/(?:\bsexo\s+|\bpersona\s+(?:del sexo\s+)?)(masculin[oa]|femenin[oa]|hombre|mujer)\b/i);
  const fechaNacimientoDetenido = obtener("fecha de nacimiento") || grupo(/(?:nacid[oa]\s+(?:el\s+)?|fecha de nacimiento\s*[:=]?\s*)(\d{1,2}\s+de\s+(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\s+de\s+\d{4}|\d{1,2}[/-]\d{1,2}[/-]\d{4})/i);
  const nacionalidadDetenido = obtener("nacionalidad") || grupo(/nacionalidad\s+(mexicana|extranjera)/i);
  const curpDetenido = obtener("CURP");
  const domicilioDetenido = obtener("domicilio de la persona detenida|domicilio del detenido|domicilio particular") || grupo(/(?:con domicilio\s+(?:(?:ubicado|declarado|referido)\s+en|en)?|domiciliad[oa] en)\s+([^.;]+)/i);
  const lugarDetencion = obtener("lugar de la detenci[oó]n|domicilio de la detenci[oó]n|ubicaci[oó]n de la detenci[oó]n") ||
    grupo(/(?:la\s+)?detenci[oó]n\s+se\s+realiz[oó]\s+a\s+las\s+[0-2]?\d:[0-5]\d\s+horas?\s+en\s+(?:la\s+)?((?:calle|avenida|av\.|bulevar)[^.;]+)/i) ||
    grupo(/(?:se (?:procedi[oó] a su |realiz[oó] la )?detenci[oó]n|fue detenid[oa])\s+(?:en|sobre)\s+([^.;]+?)(?=\s+(?:a las|siendo las|para|por)|[.;]|$)/i);
  const detencionEnLugarDeHechos = /\b(?:la detenci[oó]n se realiz[oó]|fue detenid[oa]|(?:proced[ií]|procedimos|se procedi[oó])\s+a\s+la\s+detenci[oó]n)[^.;]{0,65}\ben el (?:mismo lugar|lugar referido|lugar de los hechos)\b/i.test(plano);
  const documentoDetenido = obtener("documento de identificaci[oó]n|identificaci[oó]n presentada|credencial INE|licencia|pasaporte") || grupo(/(?:se identific[oó] con|present[oó])\s+(credencial INE|INE|licencia|pasaporte)/i);
  // El traslado a una comandancia identifica el destino, no acredita por sí
  // solo la entrega efectiva ni su fecha u hora.
  const presentacionActiva = /\b(?:present[eé]|presentamos|present[oó]|entregu[eé]|entregamos|entreg[oó])\s+a\s+(?:la persona|el detenido|la detenida)\b/i;
  const autoridadPresentacion = grupo(/\b(?:present[eé]|presentamos|present[oó]|entregu[eé]|entregamos|entreg[oó])\s+a\s+(?:la persona|el detenido|la detenida)[^.;]{0,70}?\s+(?:ante|en)\s+(?:el|la)\s+((?:juzgado|fiscal[ií]a|autoridad)[^.;,]{0,85}?)(?=\s+para\b|[.;,]|$)/i);
  const autoridadIdentificada = autoridadPresentacion || obtener("juzgado o instituci[oó]n correspondiente|juzgado|instituci[oó]n correspondiente|autoridad competente") ||
    grupo(/\b(?:presentad[oa]|entregad[oa]|puest[oa] a disposici[oó]n)(?:\s+a las [0-2]?\d:[0-5]\d horas?)?(?:\s+del mismo d[ií]a)?\s+(?:ante|en|a)\s+(?:(?:el|la)\s+)?((?:juzgado|fiscal[ií]a)[^.;,]{0,90}?)(?=\s+para\b|[.;,]|$)/i) ||
    grupo(/\b((?:Juzgado\s+C[ií]vico|Juzgado\s+Municipal|Fiscal[ií]a)[^.;,]{0,85}?)(?=\s+(?:para|donde|en turno)\b|[.;,]|$)/i);
  const municipal = autoridadIdentificada.match(/^juzgado c[ií]vico(?:\s+municipal(?:\s+de\s+chihuahua)?\b|\s+zona\s+(?:norte|sur|oriente)\b)/i);
  const zonaExplicita = autoridadIdentificada.match(/\b(?:zona\s+)?(norte|sur|oriente)\b/i)?.[1] ||
    (municipal && grupo(/\bjuzgado c[ií]vico municipal(?:\s+de\s+chihuahua)?\s*[,–—-]\s*(?:zona\s+)?(norte|sur|oriente)\b/i));
  const autoridadEntrega = municipal
    ? ["Juzgado Cívico Municipal de Chihuahua", zonaExplicita && "Zona " + zonaExplicita.toUpperCase()].filter(Boolean).join(" · ")
    : autoridadIdentificada;
  const horaPresentacionActiva = grupo(/\ba las\s+([0-2]?\d:[0-5]\d)\s+horas?\s*(?:del mismo d[ií]a|ese mismo d[ií]a)?\s*,?\s*(?:present[eé]|presentamos|present[oó]|entregu[eé]|entregamos|entreg[oó])\s+a\s+(?:la persona|el detenido|la detenida)\b/i);
  const fechaEntrega = obtener("fecha de entrega|fecha de presentaci[oó]n") || (/(?:presentad[oa]|entregad[oa])[^.;]{0,100}\b(?:del mismo d[ií]a|ese mismo d[ií]a|del mismo d[ií]a|mismo d[ií]a)\b/i.test(plano) || (presentacionActiva.test(plano) && /\ba las\s+[0-2]?\d:[0-5]\d\s+horas?\s+del mismo d[ií]a\s*,?\s*(?:present[eé]|presentamos|present[oó]|entregu[eé]|entregamos|entreg[oó])\s+a\s+(?:la persona|el detenido|la detenida)\b/i.test(plano)) ? fechaGeneral : "");
  const horaEntrega = obtener("hora de entrega|hora de presentaci[oó]n") || horaPresentacionActiva || grupo(/(?:presentad[oa]|entregad[oa]|puest[oa]\s+a\s+disposici[oó]n)\s+a\s+las\s+([0-2]?\d:[0-5]\d)\s+horas?/i);
  const policiaEntrega = obtener("polic[ií]a que entrega|elemento que entrega|oficial que entrega");
  const autoridadRecibe = obtener("juez o autoridad competente que recibe|autoridad que recibe|persona que recibe");
  const lugar = lugarEtiquetado || [calle, numeroExterior && !new RegExp(`\\b${numeroExterior}\\b`).test(calle) ? numeroExterior : "", colonia && `colonia ${colonia}`, municipio].filter(Boolean).join(", ");
  return {
    falta, lugar, nombreOficial, gradoOficial, conocimientoReporte: hechoReportado || reporte, unidadPolicial, calle, cruce, colonia, municipio, entidad,
    latitud, longitud, numeroExterior, numeroInterior, codigoPostal, entreCalle, yCalle: yCalle || transversalCruce,
    fechaConocimiento, fechaArribo, fechaDetencion, tipoConocimiento, tipoLugar, horas,
    nombreDetenido, aliasDetenido, sexoDetenido, fechaNacimientoDetenido, nacionalidadDetenido,
    curpDetenido, domicilioDetenido, lugarDetencion, detencionEnLugarDeHechos, documentoDetenido, autoridadEntrega, fechaEntrega, horaEntrega,
    policiaEntrega, autoridadRecibe,
  };
}

function nombreArchivo(folio: string) {
  const seguro = normalizarTexto(folio)
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return seguro ? `IPH-infracciones-${seguro}.pdf` : "IPH-infracciones-administrativas.pdf";
}

export async function generarPdf(props: Props): Promise<Uint8Array> {
  props = {
    ...props,
    narrativa: limpiarPendientesIph(props.narrativa),
    oficial: limpiarPendientesIph(props.oficial),
    lugar: limpiarPendientesIph(props.lugar),
    falta: limpiarPendientesIph(props.falta),
  };

  const response = await fetch(TEMPLATE_ENDPOINT, { headers: { Accept: "application/pdf" } });
  if (!response.ok) {
    let message =
      response.status === 404
        ? "Falta instalar en la aplicación el PDF original de infracciones administrativas de la Policía Municipal de Chihuahua. No se generó ningún archivo."
        : "No se pudo leer el PDF original de infracciones administrativas de la Policía Municipal de Chihuahua.";
    try {
      const details = (await response.json()) as { error?: string };
      if (details.error) message = details.error;
    } catch {
      // Keep the user-facing fallback message if the endpoint did not return JSON.
    }
    throw new Error(message);
  }

  const templateBytes = await response.arrayBuffer();
  const signature = new TextDecoder().decode(templateBytes.slice(0, 5));
  if (signature !== "%PDF-") {
    throw new Error("La fuente del formato oficial no devolvió un PDF válido.");
  }

  const extraidos = extraerCamposNarrativa(props.narrativa);
  const lugar = extraidos.lugar || props.lugar.trim();
  let falta = extraidos.tipoConocimiento === "llamada" && extraidos.conocimientoReporte
    ? extraidos.conocimientoReporte : props.falta.trim() || extraidos.falta;
  const referencia = /\b(?:art[ií]culo|art\.?)\s*(\d+)\s*(?:,\s*)?(?:fracci[oó]n|fracc\.?)\s*([IVXLCDM]+|\d+)\b/i;
  const referenciaNarrada = props.narrativa.match(referencia);
  if (referencia.test(falta) && referenciaNarrada) {
    falta = falta.replace(referencia, `Artículo ${referenciaNarrada[1]}, fracción ${referenciaNarrada[2]}`);
  }
  const hoy = new Intl.DateTimeFormat("es-MX", {
    timeZone: "America/Chihuahua", day: "2-digit", month: "2-digit", year: "numeric",
  }).format(new Date());
  const fecha = (valor: string, respaldo = hoy) => splitDate(valor) ? valor : respaldo;
  const fechaConocimiento = fecha(extraidos.fechaConocimiento);
  const fechaArribo = fecha(extraidos.fechaArribo);
  const fechaDetencion = fecha(extraidos.fechaDetencion, fechaConocimiento);
  // Priorizar la hora del mismo hecho en la narrativa que se imprime.
  const horas = {
    ...Object.fromEntries(Object.entries(props.horas).filter(([, hora]) => splitTime(hora))),
    ...Object.fromEntries(Object.entries(extraidos.horas).filter(([, hora]) => splitTime(hora))),
  };
  const textos = [props.oficial, props.folio, falta, props.lugar, props.narrativa].map(normalizarTexto);
  if (textos.some((texto) => /[^\u0000-\u00FF]/u.test(texto))) {
    throw new Error(
      "El texto contiene algún símbolo o carácter que la fuente del formato oficial no puede representar. Sustituya ese símbolo por texto sencillo; la narrativa no se recortará ni se eliminarán caracteres automáticamente.",
    );
  }

  const pdf = await PDFDocument.load(templateBytes);
  // Se validó visualmente el PDF municipal que usa esta aplicación: cuatro páginas,
  // con páginas 1 y 3 tamaño carta y páginas 2 y 4 tamaño A4.
  if (
    pdf.getPageCount() !== 4 ||
    Math.round(pdf.getPages()[0].getWidth()) !== 612 ||
    Math.round(pdf.getPages()[1].getHeight()) !== 842 ||
    Math.round(pdf.getPages()[2].getWidth()) !== 612 ||
    Math.round(pdf.getPages()[3].getHeight()) !== 842
  ) {
    throw new Error(
      "El archivo local no coincide con la versión del IPH municipal validada. No se generó el PDF para evitar colocar datos en apartados incorrectos.",
    );
  }

  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const pages = pdf.getPages();
  const page1 = pages[0];
  const folioCapturado = limpiarPendientesIph(normalizarTexto(props.folio));
  if (folioCapturado) {
    drawWrappedValue(page1, `Folio de llamada / flagrancia: ${folioCapturado}`, font, {
      x: 24, y: 705, width: 213, maxLines: 2, fontSize: 7, lineHeight: 8,
    });
  }
  const page2Narrativa = pages[1];
  const page3Detencion = pages[2];

  // SECCIÓN 1.1: la pantalla solicita nombre y placa. Cuando hay cuatro o más
  // palabras, se usa la convención mexicana: dos apellidos al final y nombres al inicio.
  // Si el formato es ambiguo, se conserva completo en Nombre(s), sin adivinar.
  const oficialCapturado = normalizarTexto(props.oficial).trim();
  const placaMatch = oficialCapturado.match(/(?:n[uú]mero de placa|no\.?\s*de placa|placa)\s*[:#-]?\s*([A-Za-z0-9-]+)/i);
  const oficialFormulario = separarGradoIph(oficialCapturado.replace(/[,;]?\s*(?:n[uú]mero de placa|no\.?\s*de placa|placa)\s*[:#-]?\s*[A-Za-z0-9-]+/i, ""));
  const nombreOficial = oficialFormulario.nombre || extraidos.nombreOficial;
  const tokensOficial = nombreOficial.split(/\s+/).filter(Boolean);
  if (tokensOficial.length >= 3 && !/\b(?:de|del|la|las|los)\b/i.test(nombreOficial)) {
    drawWrappedValue(page1, tokensOficial[tokensOficial.length - 2], font, {
      x: 43, y: 598, width: 145, maxLines: 1, fontSize: 7.0, lineHeight: 8,
    });
    drawWrappedValue(page1, tokensOficial[tokensOficial.length - 1], font, {
      x: 213, y: 598, width: 145, maxLines: 1, fontSize: 7.0, lineHeight: 8,
    });
    drawWrappedValue(page1, tokensOficial.slice(0, -2).join(" "), font, {
      x: 379, y: 598, width: 165, maxLines: 1, fontSize: 7.0, lineHeight: 8,
    });
  } else if (nombreOficial) {
    drawWrappedValue(page1, nombreOficial, font, {
      x: 379, y: 594, width: 165, maxLines: 1, fontSize: 6.8, lineHeight: 8,
    });
  }
  // El grado se obtiene del nombramiento narrado, no del nombre personal.

  const gradoPolicial = oficialFormulario.grado || extraidos.gradoOficial;
  drawWrappedValue(page1, gradoPolicial, font, { x: 205, y: 574, width: 315, maxLines: 1, fontSize: 7, lineHeight: 8 });
  // No sobreescribir el grado/cargo con el número de placa.
  // Este generador está destinado al IPH de Policía Municipal de Chihuahua.
  marcar(page1, 506.5, 531.5, font);
  drawWrappedValue(page1, extraidos.unidadPolicial, font, { x: 395, y: 558, width: 155, maxLines: 1, fontSize: 7, lineHeight: 8 });
  // Adscripción de esta instancia municipal, no ubicación inferida de la detención.
  drawWrappedValue(page1, "Chihuahua", font, { x: 43, y: 486, width: 215, maxLines: 1, fontSize: 7, lineHeight: 8 });
  drawWrappedValue(page1, "Chihuahua", font, { x: 304, y: 486, width: 215, maxLines: 1, fontSize: 7, lineHeight: 8 });



  // SECCIÓN 2.2: descripción breve del reporte o hecho extraído de la narrativa.
  drawWrappedValue(page1, falta, font, {
    x: 31, y: 330, width: page1.getWidth() - 62, maxLines: 2, fontSize: 7.0, lineHeight: 8.2,
  });

  // SECCIÓN 3.3: las etiquetas impresas quedan a la izquierda; los valores
  // se escriben sobre las líneas de captura, no encima de las etiquetas.
  const extraidosLugar = extraerCamposNarrativa(props.lugar);
  const geo = {
    calle: extraidos.calle || extraidosLugar.calle,
    cruce: extraidos.cruce || extraidosLugar.cruce,
    colonia: extraidos.colonia || extraidosLugar.colonia,
    municipio: extraidos.municipio || extraidosLugar.municipio,
    entidad: extraidos.entidad || extraidosLugar.entidad,
    latitud: extraidos.latitud || extraidosLugar.latitud,
    longitud: extraidos.longitud || extraidosLugar.longitud,
    numeroExterior: extraidos.numeroExterior || extraidosLugar.numeroExterior,
    numeroInterior: extraidos.numeroInterior || extraidosLugar.numeroInterior,
    codigoPostal: extraidos.codigoPostal || extraidosLugar.codigoPostal,
    entreCalle: extraidos.entreCalle || extraidosLugar.entreCalle,
    yCalle: extraidos.yCalle || extraidosLugar.yCalle,
  };
  const descripcionLugar = [
    geo.calle || geo.cruce,
    (geo.entreCalle || geo.yCalle) && `cruce con ${[geo.entreCalle, geo.yCalle].filter(Boolean).join(" y ")}`,
    geo.colonia && `colonia ${geo.colonia}`,
    /\b(?:acera|banqueta)\s+(?:junto|a un lado)\s+de un [aá]rbol\b/i.test(props.narrativa) && "Acera junto a un árbol",
    geo.municipio,
  ].filter(Boolean).join(", ");
  drawWrappedValue(page1, descripcionLugar, font, {
    x: 31, y: 61, width: page1.getWidth() - 72, maxLines: 2, fontSize: 7, lineHeight: 7,
  });
  const calleBase = geo.calle || geo.cruce;
  const calleSinNumero = calleBase
    .replace(geo.numeroExterior ? new RegExp("\\s*(?:n[uú]mero|n[uú]m\\.?|no\\.?)?\\s*" + geo.numeroExterior + "$", "i") : /$^/, "")
    .replace(/\\s+(?:n[uú]mero|n[uú]m\\.?|no\\.?)$/i, "")
    .trim();
  drawWrappedValue(page2Narrativa, calleSinNumero, font, {
    x: 195, y: 752, width: 355, maxLines: 1, fontSize: 6.8, lineHeight: 8,
  });
  drawWrappedValue(page2Narrativa, geo.colonia, font, {
    x: 190, y: 738, width: 360, maxLines: 1, fontSize: 6.8, lineHeight: 8,
  });
  dibujarNumeroExterior(page2Narrativa, geo.numeroExterior, 118, 724, font);
  drawWrappedValue(page2Narrativa, geo.numeroInterior, font, {
    x: 111, y: 706, width: 42, maxLines: 1, fontSize: 6.8, lineHeight: 8,
  });
  drawWrappedValue(page2Narrativa, geo.codigoPostal, font, {
    x: 111, y: 690, width: 45, maxLines: 1, fontSize: 6.8, lineHeight: 8,
  });
  drawWrappedValue(page2Narrativa, geo.entreCalle, font, {
    x: 290, y: 722, width: 260, maxLines: 1, fontSize: 6.8, lineHeight: 8,
  });
  drawWrappedValue(page2Narrativa, geo.yCalle, font, {
    x: 286, y: 698, width: 264, maxLines: 1, fontSize: 6.8, lineHeight: 8,
  });
  drawWrappedValue(page2Narrativa, geo.entidad, font, {
    x: 190, y: 675, width: 362, maxLines: 1, fontSize: 6.8, lineHeight: 8,
  });
  drawWrappedValue(page2Narrativa, geo.municipio, font, {
    x: 190, y: 661, width: 362, maxLines: 1, fontSize: 6.8, lineHeight: 8,
  });
  drawWrappedValue(page2Narrativa, geo.latitud, font, {
    x: 205, y: 586, width: 75, maxLines: 1, fontSize: 6.5, lineHeight: 7,
  });
  drawWrappedValue(page2Narrativa, geo.longitud, font, {
    x: 405, y: 586, width: 75, maxLines: 1, fontSize: 6.5, lineHeight: 7,
  });

  // SECCIÓN 2.1: marcar la vía de conocimiento sólo cuando la narrativa la identifica.
  if (extraidos.tipoConocimiento === "llamada") marcar(page1, 89, 413, font);
  if (extraidos.tipoConocimiento === "presencia") marcar(page1, 89, 402, font);
  if (extraidos.tipoConocimiento === "queja") marcar(page1, 89, 391, font);
  if (extraidos.tipoConocimiento === "otro") marcar(page1, 89, 380, font);
  drawDate(page1, fechaConocimiento, 460.8, 416.5, 11.5, font);
  // Cada dígito ocupa su propia casilla en la hora de conocimiento.
  const horaConocimiento = splitTime(horas.conocimiento);
  if (horaConocimiento) {
    const digitos = horaConocimiento.hours + horaConocimiento.minutes;
    [460, 472, 494, 506].forEach((x, i) => {
      page1.drawText(digitos[i], { x, y: 372, size: 7, font, color: rgb(0.05, 0.05, 0.05) });
    });
  }

  // SECCIÓN 3.1: las horas de arribo van en las casillas de la izquierda,
  // no en las coordenadas de la hora de conocimiento de la sección 2.
  drawDate(page1, fechaArribo, 135, 128, 11.7, font);
  // Los minutos de arribo se imprimen juntos.
  const arriboSeparado = splitTime(horas.llegada);
  if (arriboSeparado) {
    page1.drawText(arriboSeparado.hours, { x: 426, y: 126, size: 7.3, font, color: rgb(0.05, 0.05, 0.05) });
    page1.drawText(arriboSeparado.minutes, { x: 449, y: 126, size: 7.3, font, color: rgb(0.05, 0.05, 0.05) });

  }
  drawDate(page3Detencion, horas.detencion || extraerDatosUsoFuerza(props.narrativa).detencion ? fechaDetencion : "", 124, 100, 11.5, font);
  drawTime(page3Detencion, horas.detencion, 357, 392, 100, font);

  // SECCIÓN 3.2: marcar únicamente el tipo de lugar expresamente identificable.
  if (extraidos.tipoLugar === "hogar") marcar(page1, 42, 83, font);
  if (extraidos.tipoLugar === "viaPublica") marcar(page1, 160, 83, font);
  if (extraidos.tipoLugar === "transporte") marcar(page1, 328, 83, font);
  if (extraidos.tipoLugar === "taxi") marcar(page1, 472, 83, font);
  if (extraidos.tipoLugar === "metro") marcar(page1, 509, 83, font);
  if (extraidos.tipoLugar === "otro") marcar(page1, 536, 83, font);
  if (extraidos.tipoLugar === "transporte" && /cam[ií]on|microb[uú]s|combi/i.test(props.narrativa)) {
    marcar(page1, 408, 83, font);
  }

  drawNarrativa(pdf, page2Narrativa, props.narrativa, font);

  // Apartado 5.1: extraer sólo frases explícitas sobre resistencia y uso de la fuerza.
  dibujarUsoFuerza(page3Detencion, props.narrativa, font);

  // SECCIÓN 6.1: datos de la persona detenida. Sólo se imprimen valores
  // que aparezcan expresamente etiquetados en la narrativa.
  if (extraerDatosUsoFuerza(props.narrativa).detencion) marcar(page3Detencion, 149, 401, font);
  const nombreDetenido = extraidos.nombreDetenido.trim();
  const partesDetenido = nombreDetenido.split(/\s+/).filter(Boolean);
  if (partesDetenido.length >= 4) {
    drawWrappedValue(page3Detencion, partesDetenido[partesDetenido.length - 2], font, {
      x: 42, y: 365, width: 145, maxLines: 1, fontSize: 6.8, lineHeight: 8,
    });
    drawWrappedValue(page3Detencion, partesDetenido[partesDetenido.length - 1], font, {
      x: 204, y: 365, width: 145, maxLines: 1, fontSize: 6.8, lineHeight: 8,
    });
    drawWrappedValue(page3Detencion, partesDetenido.slice(0, -2).join(" "), font, {
      x: 368, y: 365, width: 180, maxLines: 1, fontSize: 6.8, lineHeight: 8,
    });
  } else if (nombreDetenido) {
    drawWrappedValue(page3Detencion, nombreDetenido, font, {
      x: 368, y: 365, width: 180, maxLines: 1, fontSize: 6.8, lineHeight: 8,
    });
  }
  drawWrappedValue(page3Detencion, extraidos.aliasDetenido, font, {
    x: 42, y: 339, width: 500, maxLines: 1, fontSize: 6.8, lineHeight: 8,
  });
  if (/^mujer|^femenin[oa]|^f$/i.test(extraidos.sexoDetenido.trim())) marcar(page3Detencion, 177, 294, font);
  if (/^hombre|^masculin[oa]|^m$/i.test(extraidos.sexoDetenido.trim())) marcar(page3Detencion, 208, 294, font);
  const fechaNacimiento = extraidos.fechaNacimientoDetenido.replace(
    /^(\d{1,2})\s+de\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\s+del?\s+(\d{4})$/i,
    (_todo, dia: string, mes: string, anio: string) => {
      const meses = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
      return dia + "/" + String(meses.indexOf(mes.toLowerCase()) + 1).padStart(2, "0") + "/" + anio;
    },
  );
  drawDate(page3Detencion, fechaNacimiento, 357, 300, 11.5, font);
  if (/mexican/i.test(extraidos.nacionalidadDetenido)) marcar(page3Detencion, 149.5, 270, font);
  if (/extranj/i.test(extraidos.nacionalidadDetenido)) marcar(page3Detencion, 214, 267, font);
  drawWrappedValue(page3Detencion, extraidos.curpDetenido, font, {
    x: 344, y: 267, width: 210, maxLines: 1, fontSize: 6.3, lineHeight: 7,
  });
  if (/INE|credencial/i.test(extraidos.documentoDetenido)) marcar(page3Detencion, 266, 325, font);
  if (/licencia/i.test(extraidos.documentoDetenido)) marcar(page3Detencion, 322, 325, font);
  if (/pasaporte/i.test(extraidos.documentoDetenido)) marcar(page3Detencion, 395, 325, font);
  if (/\b(?:no (?:contaba|cuenta|contar)|no\s+port(?:ar|aba|[oó])\s+(?:ning[uú]n\s+)?documento|sin (?:documento|identificaci[oó]n)|no present[oó] (?:documento|identificaci[oó]n))\b/i.test(props.narrativa)) {
    marcar(page3Detencion, 529, 312, font);
  }

  const calleSinNumeroExterior = (calle: string, numero: string) =>
    calle.trim()
      .replace(numero ? new RegExp("\\s*(?:n[uú]mero|n[uú]m\\.?|no\\.?)?\\s*" + numero + "$", "i") : /$^/, "")
      .replace(/\\s+(?:n[uú]mero|n[uú]m\\.?|no\\.?)$/i, "")
      .trim();

  // SECCIÓN 6.2: domicilio de la persona detenida, sólo cuando esté expresamente señalado.
  const domicilioDetenido = extraerCamposNarrativa(extraidos.domicilioDetenido);
  drawWrappedValue(page3Detencion, calleSinNumeroExterior(domicilioDetenido.calle, domicilioDetenido.numeroExterior), font, {
    x: 172, y: 222, width: 378, maxLines: 1, fontSize: 6.5, lineHeight: 7,
  });
  drawWrappedValue(page3Detencion, domicilioDetenido.colonia, font, {
    x: 172, y: 208, width: 378, maxLines: 1, fontSize: 6.5, lineHeight: 7,
  });
  dibujarNumeroExterior(page3Detencion, domicilioDetenido.numeroExterior, 104, 193, font);
  drawWrappedValue(page3Detencion, domicilioDetenido.numeroInterior, font, {
    x: 111, y: 173, width: 42, maxLines: 1, fontSize: 6.5, lineHeight: 7,
  });
  drawWrappedValue(page3Detencion, domicilioDetenido.codigoPostal, font, {
    x: 111, y: 157, width: 45, maxLines: 1, fontSize: 6.5, lineHeight: 7,
  });
  drawWrappedValue(page3Detencion, domicilioDetenido.entreCalle, font, {
    x: 287, y: 190, width: 264, maxLines: 1, fontSize: 6.5, lineHeight: 7,
  });
  drawWrappedValue(page3Detencion, domicilioDetenido.yCalle, font, {
    x: 285, y: 165, width: 266, maxLines: 1, fontSize: 6.5, lineHeight: 7,
  });
  drawWrappedValue(page3Detencion, domicilioDetenido.entidad || (domicilioDetenido.municipio === "Chihuahua" ? "Chihuahua" : ""), font, {
    x: 172, y: 143, width: 380, maxLines: 1, fontSize: 6.5, lineHeight: 7,
  });
  drawWrappedValue(page3Detencion, domicilioDetenido.municipio, font, {
    x: 172, y: 129, width: 380, maxLines: 1, fontSize: 6.5, lineHeight: 7,
  });

  // SECCIÓN 6.3: marcar coincidencia sólo cuando ambas ubicaciones se conocen.
  // Comparar componentes esenciales; la dirección del formulario puede omitir
  // "municipio de" y la narrativa puede contener detalles adicionales.
  const normalizarComponente = (valor: string) => valor.toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/\b(?:calle|avenida|av|numero|num|no|colonia|municipio|de)\b/g, " ")
    .replace(/[^a-z0-9]/g, "");
  const extraerDireccionComparable = (valor: string) => {
    const match = valor.match(/\b(?:calle|avenida|av\.)\s+([^,.;]+?)\s+(?:n[uú]mero|num\.?|no\.?|#)\s*(\d+)\b/i);
    if (!match) return null;
    const colonia = valor.match(/\bcolonia\s+([^,.;]+)/i)?.[1] || "";
    return { calle: normalizarComponente(match[1]), numero: match[2], colonia: normalizarComponente(colonia) };
  };
  const direccionHechos = extraerDireccionComparable(lugar);
  const direccionDetencion = extraerDireccionComparable(extraidos.lugarDetencion);
  const ubicacionesComparables = Boolean(direccionHechos && direccionDetencion);
  const mismoLugar = Boolean(direccionHechos && direccionDetencion &&
    direccionHechos.calle === direccionDetencion.calle &&
    direccionHechos.numero === direccionDetencion.numero &&
    (!direccionHechos.colonia || !direccionDetencion.colonia || direccionHechos.colonia === direccionDetencion.colonia)) ||
    (!extraidos.lugarDetencion && extraidos.detencionEnLugarDeHechos);
  const lugarDetencionComparar = extraidos.lugarDetencion.trim();
  if (mismoLugar) marcar(page3Detencion, 284, 75, font);
  else if (ubicacionesComparables) marcar(page3Detencion, 427, 75, font);

  // SECCIÓN 6.4: ubicación de detención distinta del lugar de los hechos.
  // No se copia automáticamente el lugar original: debe aparecer etiquetada como lugar de detención.
  const lugarDetencion = extraerCamposNarrativa(extraidos.lugarDetencion);
  if (lugarDetencionComparar && !mismoLugar) {
  drawWrappedValue(pages[3], calleSinNumeroExterior(lugarDetencion.calle, lugarDetencion.numeroExterior), font, {
    x: 172, y: 750, width: 378, maxLines: 1, fontSize: 6.5, lineHeight: 7,
  });
  drawWrappedValue(pages[3], lugarDetencion.colonia, font, {
    x: 172, y: 733, width: 378, maxLines: 1, fontSize: 6.5, lineHeight: 7,
  });
  dibujarNumeroExterior(pages[3], lugarDetencion.numeroExterior, 104, 719, font);
  drawWrappedValue(pages[3], lugarDetencion.numeroInterior, font, {
    x: 111, y: 702, width: 42, maxLines: 1, fontSize: 6.5, lineHeight: 7,
  });
  drawWrappedValue(pages[3], lugarDetencion.codigoPostal, font, {
    x: 111, y: 687, width: 45, maxLines: 1, fontSize: 6.5, lineHeight: 7,
  });
  drawWrappedValue(pages[3], lugarDetencion.entreCalle, font, {
    x: 290, y: 716, width: 260, maxLines: 1, fontSize: 6.5, lineHeight: 7,
  });
  drawWrappedValue(pages[3], lugarDetencion.yCalle, font, {
    x: 286, y: 694, width: 264, maxLines: 1, fontSize: 6.5, lineHeight: 7,
  });
  drawWrappedValue(pages[3], (lugarDetencion.entidad || (lugarDetencion.municipio === "Chihuahua" ? "Chihuahua" : "")), font, {
    x: 172, y: 671, width: 380, maxLines: 1, fontSize: 6.5, lineHeight: 7,
  });
  drawWrappedValue(pages[3], lugarDetencion.municipio, font, {
    x: 172, y: 658, width: 380, maxLines: 1, fontSize: 6.5, lineHeight: 7,
  });
  }

  // SECCIÓN 7: datos de presentación/entrega sólo cuando estén disponibles.
  drawWrappedValue(pages[3], extraidos.autoridadEntrega, font, {
    x: 195, y: 622, width: 355, maxLines: 1, fontSize: 6.8, lineHeight: 8,
  });
  drawDate(pages[3], extraidos.fechaEntrega || (splitTime(extraidos.horaEntrega) ? fechaConocimiento : ""), 159, 605, 11.5, font);
  drawTime(pages[3], extraidos.horaEntrega, 402, 425, 609, font);

  const huboEntrega = Boolean(extraidos.fechaEntrega || extraidos.horaEntrega || extraidos.policiaEntrega ||
    extraidos.autoridadRecibe || /\b(?:fue|qued[oó])\s+(?:presentad[oa]|entregad[oa]|puest[oa]\s+a\s+disposici[oó]n)\b/i.test(props.narrativa));
  const policiaEntrega = extraidos.policiaEntrega.trim() || (huboEntrega ? nombreOficial : "");
  const partesPoliciaEntrega = policiaEntrega.split(/\s+/).filter(Boolean);
  if (partesPoliciaEntrega.length >= 4) {
    drawWrappedValue(pages[3], partesPoliciaEntrega[partesPoliciaEntrega.length - 2], font, {
      x: 106, y: 572, width: 171, maxLines: 1, fontSize: 6.5, lineHeight: 7,
    });
    drawWrappedValue(pages[3], partesPoliciaEntrega[partesPoliciaEntrega.length - 1], font, {
      x: 106, y: 559, width: 171, maxLines: 1, fontSize: 6.5, lineHeight: 7,
    });
    drawWrappedValue(pages[3], partesPoliciaEntrega.slice(0, -2).join(" "), font, {
      x: 106, y: 546, width: 171, maxLines: 1, fontSize: 6.5, lineHeight: 7,
    });
  } else {
    drawWrappedValue(pages[3], policiaEntrega, font, {
      x: 106, y: 544, width: 171, maxLines: 1, fontSize: 6.5, lineHeight: 7,
    });
  }
  if (policiaEntrega) {
    drawWrappedValue(pages[3], "Dirección de Seguridad Pública Municipal de Chihuahua", font, {
      x: 106, y: 537, width: 180, maxLines: 1, fontSize: 6.6, lineHeight: 7,
    });
    drawWrappedValue(pages[3], gradoPolicial, font, {
      x: 106, y: 521, width: 170, maxLines: 1, fontSize: 6.5, lineHeight: 7,
    });
  }
  // Si se identifica a quien recibe, conservar su nombre sin confundirlo con el cargo.
  drawWrappedValue(pages[3], extraidos.autoridadRecibe, font, {
    x: 360, y: 546, width: 190, maxLines: 1, fontSize: 6.5, lineHeight: 7,
  });
  // No inventar nombre de receptor; sólo datos institucionales solicitados.
  drawWrappedValue(pages[3], extraidos.autoridadEntrega, font, {
    x: 360, y: 537, width: 190, maxLines: 1, fontSize: 7.0, lineHeight: 7,
  });
  // Acuerdo operativo: cargo institucional predeterminado del receptor.
  // El nombre de la persona que recibe permanece vacío si no se identifica.
  drawWrappedValue(pages[3], huboEntrega ? "Oficial de Acuerdos" : "", font, {
    x: 360, y: 521, width: 190, maxLines: 1, fontSize: 6.5, lineHeight: 7,
  });

  return pdf.save();
}

export default function IphPdfGenerator(props: Props) {
  const [generando, setGenerando] = useState(false);
  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null);
  const [filename, setFilename] = useState("IPH-infracciones-administrativas.pdf");
  const [error, setError] = useState("");
  const [aviso, setAviso] = useState("");

  async function generar() {
    setGenerando(true);
    setError("");
    setAviso("");
    try {
      const bytes = await generarPdf(props);
      const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      const blob = new Blob([buffer], { type: "application/pdf" });
      setPdfBlob(blob);
      setFilename(nombreArchivo(props.folio));
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "No fue posible generar el PDF del formato oficial.",
      );
    } finally {
      setGenerando(false);
    }
  }

  function descargar() {
    if (!pdfBlob) return;
    // Crear una URL desde el Blob vigente evita depender de una URL temporal
    // que el navegador haya dejado de resolver al mostrar la vista previa.
    const url = URL.createObjectURL(pdfBlob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    setAviso("Se solicitó guardar el PDF en el dispositivo.");
  }

  async function compartir() {
    if (!pdfBlob) return;
    setError("");
    setAviso("");
    const file = new File([pdfBlob], filename, { type: "application/pdf" });
    const shareData: ShareData = {
      files: [file],
      title: "Informe Policial Homologado",
      text: props.folio ? `IPH - folio ${props.folio}` : "Informe Policial Homologado de infracciones administrativas",
    };

    try {
      if (navigator.share && (!navigator.canShare || navigator.canShare({ files: [file] }))) {
        await navigator.share(shareData);
        setAviso("Se abrió el menú de compartir del dispositivo.");
        return;
      }
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === "AbortError") return;
      // If native sharing fails, allow the officer to keep the actual PDF locally.
    }

    descargar();
    setAviso("Este dispositivo no permite compartir el PDF directamente; se descargó una copia para adjuntarla en la aplicación deseada.");
  }

  return (
    <section className="w-full space-y-3">
      <button
        type="button"
        onClick={generar}
        disabled={generando}
        className="w-full rounded-xl px-4 py-3 font-semibold text-accent-foreground disabled:cursor-wait disabled:opacity-70"
        style={{ backgroundImage: "var(--gradient-dorado)" }}
      >
        {generando ? "Generando reporte IPH..." : "Generar Reporte IPH"}
      </button>

      <p className="text-xs leading-relaxed text-muted-foreground">
        Se utiliza la plantilla oficial del IPH. Se integran únicamente el lugar, la probable infracción, las horas disponibles y la narrativa; los campos sin datos comprobables quedan en blanco.
      </p>

      {error && (
        <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      )}

      {aviso && <p role="status" className="text-sm text-muted-foreground">{aviso}</p>}

      {pdfBlob && (
        <div className="fixed inset-0 z-[100] flex flex-col bg-background">
          <header className="flex items-center justify-between gap-3 border-b px-4 py-3">
            <div className="min-w-0">
              <h2 className="text-base font-bold">Reporte IPH listo</h2>
              <p className="truncate text-xs text-muted-foreground">{filename}</p>
            </div>
            <button
              type="button"
              onClick={() => {
                setPdfBlob(null);
              }}
              className="rounded-lg border px-3 py-2 text-sm"
            >
              Cerrar
            </button>
          </header>

          <p className="flex-1 px-4 py-5 text-sm text-muted-foreground">
            Guarda el reporte en tu dispositivo o compártelo como PDF.
          </p>

          <footer className="grid grid-cols-1 gap-3 border-t bg-background p-3 sm:grid-cols-2 sm:p-4">
            <button
              type="button"
              onClick={descargar}
              className="rounded-xl border px-4 py-3 text-sm font-semibold"
            >
              Guardar PDF
            </button>
            <button
              type="button"
              onClick={compartir}
              className="rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground"
            >
              Compartir PDF
            </button>
          </footer>
        </div>
      )}
    </section>
  );
}
