# Golden files

Each file here is the output of the Python original on the synthetic data in `samples/` and `examples/`.
`cases.json` lists the arguments, the exit code, and the output file of each case. The original ran from its
project folder, so file names in the reports are relative paths such as `samples/bad/945_bad.edi`. The tests
run the port from this project folder with the same arguments and compare stdout and the exit code.

Cases: clean (`clean_*`), planted defects (`defects_945_*`, `all_samples_*`), edge cases (`edge_no_isa_json`:
no ISA header and an unsupported set), rule configuration (`rules_config_text`, `options_json`), code lists
(`codes_config_json`, `codes_dates_levels_text`), QTY006 (`qty006_text`), and rule listings (`list_rules*`).

`examples/options.json` is the one input that the original repository does not have. It holds the
`options` example from the original README.
