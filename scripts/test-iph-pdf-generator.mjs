import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { PDFDocument } from "pdf-lib";
import { generarPdf } from "../src/components/IphPdfGenerator.tsx";

// Datos ficticios exclusivamente para comprobar el generador; no representan un caso real.
const templateBytes = new Uint8Array(
  await readFile(new URL("../public/iph-infracciones-administrativas.pdf", import.meta.url)),
);
const originalFetch = globalThis.fetch;
let requestedTemplate = false;

globalThis.fetch = async (input) => {
  const requested = typeof input === "string"
    ? input
    : input instanceof URL
      ? input.pathname
      : input.url;
  assert.equal(requested, "/iph-infracciones-administrativas.pdf", "Debe usar la plantilla municipal oficial local.");
  requestedTemplate = true;
  return new Response(templateBytes, {
    status: 200,
    headers: { "content-type": "application/pdf" },
  });
};

try {
  // Caso de referencia aprobado: todos los datos son ficticios.
  const narrativa = [
    "El día 2 de noviembre de 2026, el suscrito Policía Tercero Carlos Alberto Ramírez López, adscrito a la Dirección de Seguridad Pública Municipal de Chihuahua, Chihuahua, a bordo de la unidad P-123, recibió a las 20:15 horas un evento del sistema de emergencias 911 mediante la tableta electrónica de la unidad, en el que se reportaba a una persona del sexo masculino alterando el orden público en la calle Reforma número 150, colonia Centro, municipio de Chihuahua, Chihuahua. [Coordenadas georreferenciadas: pendiente].",
    "A las 20:22 horas arribé al lugar señalado, ubicado en la vía pública, donde observé a un masculino que gritaba palabras ofensivas a los transeúntes. Me identifiqué como policía municipal y le indiqué mediante comandos verbales que cesara su conducta.",
    "La persona comenzó a insultarme, se negó a obedecer las indicaciones e intentó retirarse del lugar. Al aproximarme para realizar la intervención, el masculino me empujó con ambas manos e intentó lanzar una patada, por lo que apliqué una técnica de sujeción [especificar técnica: pendiente] y control físico para impedir que continuara la agresión.",
    "Una vez controlada la situación, procedí a colocarle los candados de mano, verificando su correcta colocación. La detención se realizó a las 20:30 horas en la calle Reforma número 150, colonia Centro, municipio de Chihuahua, Chihuahua.",
    "La persona detenida manifestó llamarse José Manuel Hernández García, de sexo masculino, nacionalidad mexicana, nacido el 15 de marzo de 1995, con domicilio en calle Libertad número 245, colonia Obrera, municipio de Chihuahua, Chihuahua. Manifestó no contar en ese momento con documento de identificación.",
    "Posteriormente, el detenido fue trasladado al Juzgado Cívico Municipal de Chihuahua, donde fue presentado a las 21:05 horas del mismo día ante la autoridad competente.",
    "No se observaron lesiones visibles en la persona detenida ni en el oficial interviniente. No fue necesaria asistencia médica. [Testigos identificados: pendiente]. [Objetos asegurados: pendiente].",
  ].join("\n\n");

  const { extraerCamposNarrativa } = await import("../src/components/IphPdfGenerator.tsx");
  const datos = extraerCamposNarrativa(narrativa);
  assert.equal(datos.unidadPolicial, "P-123", "Debe recuperar la unidad P-123.");
  assert.equal(datos.tipoConocimiento, "llamada", "El aviso 911 debe marcar llamada de emergencia.");
  assert.equal(datos.horas.conocimiento, "20:15");
  assert.equal(datos.horas.llegada, "20:22");
  assert.equal(datos.horas.detencion, "20:30");
  assert.equal(datos.nombreDetenido, "José Manuel Hernández García");
  assert.equal(datos.horaEntrega, "21:05");
  assert.match(datos.calle, /Reforma/i, "No debe confundir el lugar de hechos con el domicilio del detenido.");
  assert.doesNotMatch(datos.calle, /Libertad/i);

  const bytes = await generarPdf({
    oficial: "Carlos Alberto Ramírez López",
    folio: "TEST-IPH-2026-001",
    falta: "Alteración del orden público reportada al 911",
    lugar: "Calle Reforma número 150, colonia Centro, municipio de Chihuahua, Chihuahua",
    horas: { conocimiento: "20:15", llegada: "20:22", detencion: "20:30" },
    narrativa,
  });

  assert.equal(requestedTemplate, true, "Debe solicitar la plantilla oficial.");
  assert.ok(bytes.byteLength > 10_000, "El PDF generado debe tener contenido suficiente.");
  assert.equal(new TextDecoder().decode(bytes.slice(0, 5)), "%PDF-", "La salida debe tener firma PDF.");

  const pdf = await PDFDocument.load(bytes);
  assert.equal(pdf.getPageCount(), 4, "La salida debe preservar las cuatro páginas del formato oficial.");
  const expected = [[612, 792], [595.6, 842], [612, 792], [595.6, 842]];
  pdf.getPages().forEach((page, index) => {
    assert.ok(Math.abs(page.getWidth() - expected[index][0]) < 1, `Ancho inesperado en página ${index + 1}`);
    assert.ok(Math.abs(page.getHeight() - expected[index][1]) < 1, `Alto inesperado en página ${index + 1}`);
  });

  await mkdir("test-output", { recursive: true });
  await writeFile("test-output/iph-pdf-preview.pdf", bytes);

  // Segundo escenario independiente: observación directa, sin llamada al 911.
  // No se deben trasladar al segundo caso los datos del primer detenido.
  const narrativaDirecta = [
    "El día 4 de noviembre de 2026, el suscrito Policía Segundo Luis Fernando Ortega Ruiz, adscrito a la Dirección de Seguridad Pública Municipal de Chihuahua, a bordo de la unidad P-456, durante un recorrido de vigilancia observé directamente a las 18:10 horas a una persona alterando el orden en la vía pública, sobre la calle Independencia número 80, colonia Centro, municipio de Chihuahua, Chihuahua.",
    "A las 18:12 horas arribé al lugar e indiqué mediante comandos verbales que cesara la conducta. La persona obedeció las indicaciones y no opuso resistencia física.",
    "A las 18:18 horas se realizó la detención en la calle Independencia número 80, colonia Centro, municipio de Chihuahua, Chihuahua. La persona manifestó llamarse Pedro Antonio Silva Torres, de sexo masculino, nacionalidad mexicana, nacido el 10 de abril de 1998, con domicilio declarado en Calle Prueba número 67, colonia Obrera, Chihuahua, Chihuahua; manifestó no portar documento de identificación.",
    "Fue presentado a las 18:45 horas del mismo día en el Juzgado Cívico Municipal de Chihuahua. No se observaron lesiones y no fue necesaria asistencia médica.",
  ].join("\n\n");
  const directos = extraerCamposNarrativa(narrativaDirecta);
  assert.equal(directos.tipoConocimiento, "presencia", "La observación directa no debe marcarse como llamada de emergencia.");
  assert.equal(directos.unidadPolicial, "P-456");
  assert.equal(directos.domicilioDetenido, "Calle Prueba número 67, colonia Obrera, Chihuahua, Chihuahua");
  assert.equal(directos.nombreDetenido, "Pedro Antonio Silva Torres");
  assert.match(directos.calle, /Independencia/i);
  assert.doesNotMatch(directos.calle, /Morelos/i);
  const pdfDirecto = await generarPdf({
    oficial: "Luis Fernando Ortega Ruiz",
    folio: "TEST-IPH-2026-002",
    falta: "Alteración del orden observada directamente",
    lugar: "Calle Independencia número 80, colonia Centro, Chihuahua",
    horas: { conocimiento: "18:10", llegada: "18:12", detencion: "18:18" },
    narrativa: narrativaDirecta,
  });
  assert.equal((await PDFDocument.load(pdfDirecto)).getPageCount(), 4);
  await writeFile("test-output/iph-pdf-observacion-directa.pdf", pdfDirecto);


  const tolerante = await generarPdf({
    oficial: "Luis Fernando Ortega Ruiz",
    folio: "TEST-IPH-TOLERANTE",
    falta: "Alteración del orden observada directamente. ".repeat(90),
    lugar: "Calle Independencia número 80, colonia Centro, Chihuahua",
    horas: { conocimiento: "18:02", llegada: "18:04", detencion: "18:05" },
    narrativa: narrativaDirecta + "\n\n" + "Texto ficticio de control para comprobar la continuidad del relato. ".repeat(150) + " FIN DEL RELATO DE PRUEBA.",
  });
  assert.ok((await PDFDocument.load(tolerante)).getPageCount() > 4, "La narrativa extensa debe conservarse en el anexo.");
  await writeFile("test-output/iph-pdf-tolerante.pdf", tolerante);

  // Confirmar que la extracción usada por el generador respeta la regla acordada
  // sin deducir resistencia física, lesiones o atención médica.
  const { extraerDatosUsoFuerza } = await import("../src/components/IphPdfGenerator.tsx");
  const usoFuerza = extraerDatosUsoFuerza("Se procedió a la detención de la persona.");
  assert.equal(usoFuerza.detencion, true);
  assert.match(usoFuerza.descripcion, /comandos verbales/i);
  assert.match(usoFuerza.descripcion, /presencia policial/i);
  assert.doesNotMatch(usoFuerza.descripcion, /candados de mano/i);
  assert.equal(usoFuerza.resistencia, "");


  const patrullaje = "Durante el patrullaje por las calles 28 y Hacienda de la colonia Campesina una servidora se percata a unos 8 metros de un masculino sentado sobre la acera a un lado de un árbol. Se le informa sobre el artículo 34 fracción II del reglamento para el municipio de Chihuahua por lo cual sería detenido y son colocados los candados de mano flexibles y es abordado a la unidad para su traslado a la Comandancia Zona Norte para ser remisionado y puesto a disposición del juez cívico en turno.";
  const llamada = "El día 6 de diciembre del 2026, a las 18:12 horas recibí un reporte del 911 sobre una invasión de la vía pública en calle Reforma número 123, colonia Centro, Chihuahua, Chihuahua. A las 18:21 horas arribé al lugar. A las 18:40 horas presenté a la persona detenida ante el Juzgado Cívico Municipal de Chihuahua, Zona Oriente.";
  const directo = extraerCamposNarrativa(patrullaje);
  assert.equal(directo.tipoConocimiento, "presencia");
  assert.equal(directo.calle, "Calle 28");
  assert.equal(directo.yCalle, "Hacienda");
  assert.equal(directo.colonia, "Campesina");
  assert.equal(directo.municipio, "");
  assert.equal(directo.autoridadEntrega, "");
  assert.equal(directo.fechaConocimiento, "");
  assert.match(extraerDatosUsoFuerza(patrullaje).descripcion, /candados de mano flexibles/i);
  assert.doesNotMatch(extraerDatosUsoFuerza(patrullaje).descripcion, /reglamento|comandancia/i);
  const porLlamada = extraerCamposNarrativa(llamada);
  assert.equal(porLlamada.tipoConocimiento, "llamada");
  assert.match(porLlamada.conocimientoReporte, /invasi[oó]n de la v[ií]a p[uú]blica/i);
  assert.equal(porLlamada.fechaConocimiento, "6/12/2026");
  assert.equal(porLlamada.horas.conocimiento, "18:12");
  assert.match(porLlamada.autoridadEntrega, /ORIENTE/);
  for (const [folio, narrativa, horas] of [
    ["patrullaje-fecha-local", patrullaje, { conocimiento: "20:00", llegada: "20:00", detencion: "20:04" }],
    ["llamada-fecha-explicita", llamada, { conocimiento: "18:10", llegada: "18:20" }],
  ]) {
    const pdf = await generarPdf({
      oficial: "Policía 2o Lucía Isabel Flores Díaz", folio,
      falta: "Art. 32 Fracc. II Ingerir bebidas alcohólicas en vía pública",
      lugar: "", horas, narrativa,
    });
    assert.equal((await PDFDocument.load(pdf)).getPageCount(), 4);
    await writeFile(`test-output/iph-pdf-${folio}.pdf`, pdf);
  }

  console.log("Prueba de generación IPH PDF completada: plantilla oficial, firma, cuatro páginas y dimensiones verificadas.");
} finally {
  globalThis.fetch = originalFetch;
}
