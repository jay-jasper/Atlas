import { tool } from "atlas-sdk";
import { Gif } from "./Gif";
import { Shrink } from "./Shrink";

tool({
  shrink: { view: ({ files }) => <Shrink given={files} /> },
  gif: { view: ({ files }) => <Gif given={files} /> },
});
