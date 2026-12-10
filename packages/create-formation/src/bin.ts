#!/usr/bin/env node
import { buildProgram } from "@formationjs/cli";

import { createArguments } from "./arguments.js";

await buildProgram().parseAsync([...createArguments(process.argv)]);
