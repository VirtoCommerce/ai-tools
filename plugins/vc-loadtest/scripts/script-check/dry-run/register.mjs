// scripts/script-check/dry-run/register.mjs — `node --import` entry of the dry-run child: installs the loader hooks.
import { register } from "node:module";

register("./hooks.mjs", import.meta.url);
