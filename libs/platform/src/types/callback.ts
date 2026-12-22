/** What a function of the application calls, once, with its answer. */
export type Callback<Value = void> = (error?: Error | null, value?: Value) => void;
