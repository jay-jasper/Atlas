import { mount } from "nsh";
import { Window } from "nsh/desktop";
import { Settings } from "./Settings";

mount(() => (
  <Window id="main">
    <Settings />
  </Window>
));
