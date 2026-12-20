# Equipment research

The equipment picker searches the current [Forschungszentrum Jülich HPLib catalog](https://github.com/FZJ-IEK3-VSA/hplib) of Heat Pump KEYMARK-derived models and the direct source adapters below. An outdoor unit and a bundle with a domestic tank can be selected independently. A missing match can be saved as an unverified identifier. Models without a usable performance point are excluded from heat pump calculations.

| Provider | Coverage and purpose |
| --- | --- |
| HPLib structured catalog | Search across manufacturers. Published reference points and separately labeled regression estimates. |
| [Panasonic Aquarea J technical catalogue](https://cdn.aircon.panasonic.eu/uploads/IE/Catalogues/PIR_AQ_J_GEN_MONOBLOC_HP_20.pdf#page=7) | Published capacity and COP tables and selected operating limits. The PDF parser confirms the ordered model columns before reading the matching values. |
| [Heat Pump KEYMARK](https://www.heatpumpkeymark.com/en/?cHash=a9bba24f16c9d57722d6b978352a8e8e&tx_pskeymark_frontend%5Baction%5D=showSubtype&tx_pskeymark_frontend%5Bcontroller%5D=Frontend&tx_pskeymark_frontend%5Bsubtype%5D=6889&type=109126) | Exact Panasonic WH-MDC09J3E5 public certificate HTML. Used for published electrical input, test points and defrost test status when available. |

Direct HTML and PDF extraction covers known document layouts. EPREL, authenticated manufacturer databases, and additional manufacturer families require their own provider and source permissions. Field names, units, conditions, source links, available dates and retrieval timestamps are preserved in the normalized profile. Missing fields are kept empty. Conflicts for the same operating condition record the alternatives and prioritize manufacturer and certified evidence over research-derived values.

The server fetches maintained references at fixed HTTPS URLs, with download, timeout and request limits. The browser caches query results and profiles in IndexedDB and persists the selected profile with the installation. Refresh in Settings rechecks the selected model while keeping its installation calibration keyed to model identity. A failed refresh can retain the cached profile with its original timestamp.

The simulated heat pump interpolates thermal and electrical performance over supported outdoor and water conditions. It derates conservatively outside the sampled envelope, uses a wider range for fitted points and applies sourced limits. Simulated part-load scheduling requires a known inverter classification and minimum output. Standby and separate auxiliary input are included when sourced. Published SCOP stays separate from instantaneous COP. A published integrated heater rating leaves the separate simulated heater opt-in.
