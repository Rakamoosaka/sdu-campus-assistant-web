// Reads an uploaded schedule on this device; the file itself is never sent anywhere.
import { combineReadings, parseSchedule, parseSlots, type ParsedSchedule, type Word } from "./scheduleParser";

const MAX_BYTES = 15 * 1024 * 1024;

export class ScheduleError extends Error {}

async function openPdf(file: File) {
  const [pdfjs, worker] = await Promise.all([
    import("pdfjs-dist/legacy/build/pdf.mjs"),
    import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url"),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  return pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
}

function resized(image: HTMLCanvasElement | ImageBitmap, scale: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  const context = canvas.getContext("2d")!;
  context.imageSmoothingQuality = "high";
  context.fillStyle = "white";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

async function recognise(image: HTMLCanvasElement, progress: (part: number) => void): Promise<ParsedSchedule> {
  const [tesseract, worker, core, language] = await Promise.all([
    import("tesseract.js"),
    import("tesseract.js/dist/worker.min.js?url"),
    import("tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url"),
    import("@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url"),
  ]);
  const address = (path: string) => new URL(path, location.href).href;
  const engine = await new Promise<Awaited<ReturnType<typeof tesseract.default.createWorker>>>(
    (resolve, reject) => {
      tesseract.default
        .createWorker("eng", 1, {
          workerPath: address(worker.default),
          corePath: address(core.default),
          // The engine appends "/eng.traineddata.gz"; after "#" that leaves our own file's address intact.
          langPath: address(language.default) + "#",
          workerBlobURL: false,
          cacheMethod: "none",
          // Without this a failed start would never settle.
          errorHandler: reject,
        })
        .then(resolve, reject);
    },
  );
  try {
    // Each way of reading misses different things, so several are combined.
    const { AUTO, SPARSE_TEXT } = tesseract.default.PSM;
    const longest = Math.max(image.width, image.height);
    const other = resized(image, longest > 1900 ? 1600 / longest : 1.3);
    const passes = [image, other].flatMap((picture) =>
      [AUTO, SPARSE_TEXT].map((mode) => ({ picture, mode })),
    );
    const readings: ParsedSchedule[] = [];
    for (const { picture, mode } of passes) {
      await engine.setParameters({ tessedit_pageseg_mode: mode });
      const { data: page } = await engine.recognize(picture);
      const words: Word[] = page.words.map((w) => ({
        text: w.text,
        x: w.bbox.x0,
        y: (w.bbox.y0 + w.bbox.y1) / 2,
        width: w.bbox.x1 - w.bbox.x0,
      }));
      readings.push(parseSlots(words, true));
      progress(readings.length / passes.length);
    }
    return combineReadings(readings);
  } finally {
    await engine.terminate();
  }
}

async function canvasFromImage(file: File) {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new ScheduleError("This image can't be opened. Use a PNG or JPG screenshot, or the PDF.");
  }
  // Leave ordinary screenshots as they are; only bring extreme sizes into a readable range.
  const longest = Math.max(bitmap.width, bitmap.height);
  const canvas = resized(bitmap, longest > 3000 ? 3000 / longest : longest < 1100 ? 1500 / longest : 1);
  bitmap.close();
  return canvas;
}

async function readPdf(file: File, progress: (part: number) => void): Promise<ParsedSchedule> {
  let pdf;
  try {
    pdf = await openPdf(file);
  } catch {
    throw new ScheduleError("This PDF can't be opened. It may be damaged or password-protected.");
  }
  for (let number = 1; number <= Math.min(pdf.numPages, 4); number++) {
    const page = await pdf.getPage(number);
    const height = page.view[3];
    const words: Word[] = [];
    for (const item of (await page.getTextContent()).items) {
      if (!("str" in item) || !item.str.trim()) continue;
      words.push({
        text: item.str.trim(),
        x: item.transform[4],
        y: height - item.transform[5],
        width: item.width,
      });
    }
    const schedule = parseSchedule(words);
    if (schedule.classes.length) return schedule;
    if (!words.length) {
      // A scanned page: read its picture instead.
      const viewport = page.getViewport({ scale: 2400 / page.view[2] });
      const canvas = document.createElement("canvas");
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      await page.render({ canvasContext: canvas.getContext("2d")!, viewport }).promise;
      const scanned = await recognise(canvas, progress);
      if (scanned.classes.length) return scanned;
    }
  }
  return { term: "", classes: [] };
}

export async function readSchedule(file: File, progress: (part: number) => void) {
  if (file.size > MAX_BYTES) throw new ScheduleError("The file is larger than 15 MB.");
  const pdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
  if (!pdf && !file.type.startsWith("image/"))
    throw new ScheduleError("Choose a PDF or an image of your schedule.");
  const schedule = pdf
    ? await readPdf(file, progress)
    : await recognise(await canvasFromImage(file), progress);
  if (!schedule.classes.length)
    throw new ScheduleError(
      "No classes were found. Make sure the whole table is visible, with the days on top and the hours on the left.",
    );
  return schedule;
}
