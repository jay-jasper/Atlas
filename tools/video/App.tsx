import { tool } from "atlas-sdk";
import { keepBar } from "../shared/fileBar";
import { Gif } from "./Gif";
import { Shrink } from "./Shrink";
import { dropped } from "./work";

keepBar(dropped);
tool({
  shrink: { view: ({ files }) => <Shrink given={files} /> },
  gif: { view: ({ files }) => <Gif given={files} /> },
});
