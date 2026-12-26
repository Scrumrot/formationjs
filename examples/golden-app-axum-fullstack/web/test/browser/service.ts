import { SERVICE } from "./addresses";
import { TOLD_SERVICE } from "./callers";
import { hasToBeBuilt, started } from "./program";
import { authentication } from "./published";
import { tell } from "./settings";
import { heldTo } from "./written-for";

// The project's own service, for a browser's run: the program, told where to
// listen and who to believe about who is calling.

heldTo(authentication);
hasToBeBuilt();

// What the terminal says of who is calling goes from here before anything is
// started, as it does in every process of the run.
tell({});

started(SERVICE.port, TOLD_SERVICE);
