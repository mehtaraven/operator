/**
 * Public entry of the operator module. The host service imports only from here; everything else in this folder is private.
 * See README.md for what the module does and the few places the host touches it.
 */
export { OPERATOR_UI_PATH, registerOperator } from "./router";
export type { OperatorHostOptions } from "./router";
