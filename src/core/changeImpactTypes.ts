export interface ImpactSymbol { name:string; kind:string; hash:string; }
export interface ImpactSymbolChange { name:string; kind:string; change:'added'|'removed'|'modified'; }
export interface ImpactDependent { path:string; distance:number; via:string; }
export interface ImpactReference { symbol:string; path:string; line:number; column:number; }
export interface ImpactReferences { status:'bounded'|'incomplete'|'unavailable'; entries:ImpactReference[]; }
export interface SemanticBindingEvidence {
  before:{name:string;line:number;column:number;contentHash:string};after:{name:string;line:number;column:number;contentHash:string};
  consumer:string;localName:string;beforeImportLine:number;afterImportLine:number;
  beforeConsumerHash:string;afterConsumerHash:string;
  relation:'same-export-name'|'rename-candidate';
}
export interface SemanticBindingAnalysis {status:'bounded'|'incomplete'|'unavailable';entries:SemanticBindingEvidence[];}
export interface ImpactAnalysis {
  symbols:ImpactSymbolChange[];
  dependents:ImpactDependent[];
  imports:{added:string[];removed:string[]};
  incomplete:boolean;
  unresolvedImports:number;
  graph?:DependencyEdge[];
  references?:ImpactReferences;
  semanticBindings?:SemanticBindingAnalysis;
}
export interface DependencyEdge { importer:string; dependency:string; }
export interface ImpactWorkerRequest {
  files:Record<string,string>;
  target:string;
  before?:string;
  includeGraph?:boolean;
  tsConfigUnavailable?:boolean;
  omitImportDelta?:boolean;
  beforeFiles?:Record<string,string>;
}
