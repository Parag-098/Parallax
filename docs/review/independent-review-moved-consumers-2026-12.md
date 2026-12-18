# Independent review of moved semantic consumers

The reviewer reproduced an ambiguous case in which a reused consumer path appeared to support a rename while the original consumer text moved elsewhere. The initial matcher omitted that competing move from its mapping checks. The reviewer also noted indistinguishable witness choices in the interface.

The revised matcher includes all qualifying move edges before checking declaration mapping uniqueness. The interface shows each local alias and line. A regression test covers the reused-path case, alongside unique moves and duplicate copies. The reviewer approved the revised change after reproducing the expected results.
