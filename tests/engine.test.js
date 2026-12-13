import { test } from "node:test";
import { coreCases } from "./core-cases.js";
import { analysisCases } from "./analysis-cases.js";
import { masteringCases } from "./mastering-cases.js";
import { dspCases } from "./dsp-cases.js";
for (const [name, run] of Object.entries({ ...coreCases, ...analysisCases, ...masteringCases, ...dspCases })) test(name, run);
