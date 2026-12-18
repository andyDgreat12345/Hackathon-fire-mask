# KIT house and office location benchmarks

The Institute for Automation and Applied Informatics (IAI) at Karlsruhe Institute of Technology (KIT) publishes the Office Building and FZK Haus as fictional IFC4 examples. The publisher permits unrestricted use and asks for attribution. [KIT source catalogue and terms](https://www.ifcwiki.org/index.php?title=KIT_IFC_Examples).

| Source model | SHA-256 of the original IFC | Export folder |
| --- | --- | --- |
| [Office Building](https://www.ifcwiki.org/images/9/98/AC20-Institute-Var-2.ifc) | cfb2124497b25d9a72101075e84be0feb44ff669cb1bd3251be11efebeea945c | public/models/kit-office |
| [FZK Haus](https://www.ifcwiki.org/images/e/e3/AC20-FZK-Haus.ifc) | 70cc8ff245fc0894201d96496c031005a5cbd7a96b22d8a1b87c5a883fb77994 | public/models/kit-house |

Use Node 24 with an external installation of web-ifc 0.0.77. Run the importer and scorer once for each row, with the source path and output folder from that row. The reference file is local and intermediate.

    export WEB_IFC_MODULE=/absolute/path/to/web-ifc-api-node.js
    node tools/office-model/import.cjs /absolute/path/to/AC20-FZK-Haus.ifc public/models/kit-house /tmp/house-bodies.json
    node tools/office-model/score.mjs public/models/kit-house/rooms.json /tmp/house-bodies.json public/models/kit-house/score.json

## Source storeys

The importer checks that the project assigns unprefixed metres as its length unit. For every source storey it compares the declared elevation against the fully composed placement, including its parents. Both must agree to within 1 mm in these models. Labels and room membership come from IFC entities and aggregation relationships. A storey elevation is a datum in the architectural model. The floor-to-floor distance and a room's interior height can differ.

| Model | Storeys in ascending elevation (model metres) | Source spaces per storey |
| --- | --- | --- |
| Office | Keller −3, Erdgeschoss 0, 1. Obergeschoss 3, 2. Obergeschoss 6, Dachgeschoss 9 | 17, 18, 22, 22, 3 |
| FZK Haus | Erdgeschoss 0, Dachgeschoss 2.7 | 6, 1 |

The export retains room numbers, names, plan polygons, vertical extents and sloped space geometry where necessary. Source-space solids are exported separately for scoring. The converter accepts these two exact file revisions. Other IFC exports may use different units, representations or datums.

## Room and storey checks

The scorer samples twelve points per space. A vertical ray test against the source solids supplies the reference space at each point. The room resolver uses those points only through the noisy simulated observation, checking its horizontal disk and elevation interval against the exported geometry. Sloped spaces also use a 3D surface intersection and an oblique ray. The models are the common reference for both computations. Physical device accuracy and actual evacuation times require separate measurements.

Every modeled space has a selectable start position taken from the scored interior points. Among those points the selector prefers greater tested interior clearance and then a height close to 1.2 m above the storey's datum. The score file also includes an example with candidates on more than one storey.

The storey score projects candidate rooms onto their source storeys. One candidate storey can still include several possible rooms or unmodeled space. The scorer records candidate coverage, single correct and incorrect floor candidates, multiple floor candidates, and unknowns. It also tests 984 points outside the space solids per model.

The two bias trials deliberately misstate horizontal or vertical measurement quality. In the vertical challenge the upward offset equals the model's ground-to-next-storey spacing. A confidently wrong result is retained in the report. Equal room sampling measures coverage across the model and does not estimate where people will be in an emergency.
