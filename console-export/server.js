// @bun
var __defProp = Object.defineProperty;
var __returnValue = (v) => v;
function __exportSetter(name, newValue) {
  this[name] = __returnValue.bind(null, newValue);
}
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, {
      get: all[name],
      enumerable: true,
      configurable: true,
      set: __exportSetter.bind(all, name)
    });
};

// server/src/schema.ts
var exports_schema = {};
__export(exports_schema, {
  dailyLogs: () => dailyLogs,
  evalRuns: () => evalRuns,
  events: () => events,
  liveEventBatches: () => liveEventBatches,
  members: () => members,
  portraitCleanup: () => portraitCleanup,
  settings: () => settings
});

// server-local.ts
import { chmodSync, existsSync as existsSync3, mkdirSync, renameSync as renameSync2, unlinkSync as unlinkSync3 } from "fs";
import { resolve as resolve6, sep } from "path";

// server/src/postgres.ts
var {SQL: SQL3 } = globalThis.Bun;

// node_modules/drizzle-orm/bun-sql/driver.js
var {SQL: SQL2 } = globalThis.Bun;

// node_modules/drizzle-orm/entity.js
var entityKind = Symbol.for("drizzle:entityKind");
var hasOwnEntityKind = Symbol.for("drizzle:hasOwnEntityKind");
function is(value, type) {
  if (!value || typeof value !== "object") {
    return false;
  }
  if (value instanceof type) {
    return true;
  }
  if (!Object.prototype.hasOwnProperty.call(type, entityKind)) {
    throw new Error(`Class "${type.name ?? "<unknown>"}" doesn't look like a Drizzle entity. If this is incorrect and the class is provided by Drizzle, please report this as a bug.`);
  }
  let cls = Object.getPrototypeOf(value).constructor;
  if (cls) {
    while (cls) {
      if (entityKind in cls && cls[entityKind] === type[entityKind]) {
        return true;
      }
      cls = Object.getPrototypeOf(cls);
    }
  }
  return false;
}

// node_modules/drizzle-orm/logger.js
class ConsoleLogWriter {
  static [entityKind] = "ConsoleLogWriter";
  write(message) {
    console.log(message);
  }
}

class DefaultLogger {
  static [entityKind] = "DefaultLogger";
  writer;
  constructor(config) {
    this.writer = config?.writer ?? new ConsoleLogWriter;
  }
  logQuery(query, params) {
    const stringifiedParams = params.map((p) => {
      try {
        return JSON.stringify(p);
      } catch {
        return String(p);
      }
    });
    const paramsStr = stringifiedParams.length ? ` -- params: [${stringifiedParams.join(", ")}]` : "";
    this.writer.write(`Query: ${query}${paramsStr}`);
  }
}

class NoopLogger {
  static [entityKind] = "NoopLogger";
  logQuery() {}
}

// node_modules/drizzle-orm/query-promise.js
class QueryPromise {
  static [entityKind] = "QueryPromise";
  [Symbol.toStringTag] = "QueryPromise";
  catch(onRejected) {
    return this.then(undefined, onRejected);
  }
  finally(onFinally) {
    return this.then((value) => {
      onFinally?.();
      return value;
    }, (reason) => {
      onFinally?.();
      throw reason;
    });
  }
  then(onFulfilled, onRejected) {
    return this.execute().then(onFulfilled, onRejected);
  }
}

// node_modules/drizzle-orm/column.js
class Column {
  constructor(table, config) {
    this.table = table;
    this.config = config;
    this.name = config.name;
    this.keyAsName = config.keyAsName;
    this.notNull = config.notNull;
    this.default = config.default;
    this.defaultFn = config.defaultFn;
    this.onUpdateFn = config.onUpdateFn;
    this.hasDefault = config.hasDefault;
    this.primary = config.primaryKey;
    this.isUnique = config.isUnique;
    this.uniqueName = config.uniqueName;
    this.uniqueType = config.uniqueType;
    this.dataType = config.dataType;
    this.columnType = config.columnType;
    this.generated = config.generated;
    this.generatedIdentity = config.generatedIdentity;
  }
  static [entityKind] = "Column";
  name;
  keyAsName;
  primary;
  notNull;
  default;
  defaultFn;
  onUpdateFn;
  hasDefault;
  isUnique;
  uniqueName;
  uniqueType;
  dataType;
  columnType;
  enumValues = undefined;
  generated = undefined;
  generatedIdentity = undefined;
  config;
  mapFromDriverValue(value) {
    return value;
  }
  mapToDriverValue(value) {
    return value;
  }
  shouldDisableInsert() {
    return this.config.generated !== undefined && this.config.generated.type !== "byDefault";
  }
}

// node_modules/drizzle-orm/column-builder.js
class ColumnBuilder {
  static [entityKind] = "ColumnBuilder";
  config;
  constructor(name, dataType, columnType) {
    this.config = {
      name,
      keyAsName: name === "",
      notNull: false,
      default: undefined,
      hasDefault: false,
      primaryKey: false,
      isUnique: false,
      uniqueName: undefined,
      uniqueType: undefined,
      dataType,
      columnType,
      generated: undefined
    };
  }
  $type() {
    return this;
  }
  notNull() {
    this.config.notNull = true;
    return this;
  }
  default(value) {
    this.config.default = value;
    this.config.hasDefault = true;
    return this;
  }
  $defaultFn(fn) {
    this.config.defaultFn = fn;
    this.config.hasDefault = true;
    return this;
  }
  $default = this.$defaultFn;
  $onUpdateFn(fn) {
    this.config.onUpdateFn = fn;
    this.config.hasDefault = true;
    return this;
  }
  $onUpdate = this.$onUpdateFn;
  primaryKey() {
    this.config.primaryKey = true;
    this.config.notNull = true;
    return this;
  }
  setName(name) {
    if (this.config.name !== "")
      return;
    this.config.name = name;
  }
}

// node_modules/drizzle-orm/table.utils.js
var TableName = Symbol.for("drizzle:Name");

// node_modules/drizzle-orm/pg-core/foreign-keys.js
class ForeignKeyBuilder {
  static [entityKind] = "PgForeignKeyBuilder";
  reference;
  _onUpdate = "no action";
  _onDelete = "no action";
  constructor(config, actions) {
    this.reference = () => {
      const { name, columns, foreignColumns } = config();
      return { name, columns, foreignTable: foreignColumns[0].table, foreignColumns };
    };
    if (actions) {
      this._onUpdate = actions.onUpdate;
      this._onDelete = actions.onDelete;
    }
  }
  onUpdate(action) {
    this._onUpdate = action === undefined ? "no action" : action;
    return this;
  }
  onDelete(action) {
    this._onDelete = action === undefined ? "no action" : action;
    return this;
  }
  build(table) {
    return new ForeignKey(table, this);
  }
}

class ForeignKey {
  constructor(table, builder) {
    this.table = table;
    this.reference = builder.reference;
    this.onUpdate = builder._onUpdate;
    this.onDelete = builder._onDelete;
  }
  static [entityKind] = "PgForeignKey";
  reference;
  onUpdate;
  onDelete;
  getName() {
    const { name, columns, foreignColumns } = this.reference();
    const columnNames = columns.map((column) => column.name);
    const foreignColumnNames = foreignColumns.map((column) => column.name);
    const chunks = [
      this.table[TableName],
      ...columnNames,
      foreignColumns[0].table[TableName],
      ...foreignColumnNames
    ];
    return name ?? `${chunks.join("_")}_fk`;
  }
}

// node_modules/drizzle-orm/tracing-utils.js
function iife(fn, ...args) {
  return fn(...args);
}

// node_modules/drizzle-orm/pg-core/unique-constraint.js
function uniqueKeyName(table, columns) {
  return `${table[TableName]}_${columns.join("_")}_unique`;
}

// node_modules/drizzle-orm/pg-core/utils/array.js
function parsePgArrayValue(arrayString, startFrom, inQuotes) {
  for (let i = startFrom;i < arrayString.length; i++) {
    const char = arrayString[i];
    if (char === "\\") {
      i++;
      continue;
    }
    if (char === '"') {
      return [arrayString.slice(startFrom, i).replace(/\\/g, ""), i + 1];
    }
    if (inQuotes) {
      continue;
    }
    if (char === "," || char === "}") {
      return [arrayString.slice(startFrom, i).replace(/\\/g, ""), i];
    }
  }
  return [arrayString.slice(startFrom).replace(/\\/g, ""), arrayString.length];
}
function parsePgNestedArray(arrayString, startFrom = 0) {
  const result = [];
  let i = startFrom;
  let lastCharIsComma = false;
  while (i < arrayString.length) {
    const char = arrayString[i];
    if (char === ",") {
      if (lastCharIsComma || i === startFrom) {
        result.push("");
      }
      lastCharIsComma = true;
      i++;
      continue;
    }
    lastCharIsComma = false;
    if (char === "\\") {
      i += 2;
      continue;
    }
    if (char === '"') {
      const [value2, startFrom2] = parsePgArrayValue(arrayString, i + 1, true);
      result.push(value2);
      i = startFrom2;
      continue;
    }
    if (char === "}") {
      return [result, i + 1];
    }
    if (char === "{") {
      const [value2, startFrom2] = parsePgNestedArray(arrayString, i + 1);
      result.push(value2);
      i = startFrom2;
      continue;
    }
    const [value, newStartFrom] = parsePgArrayValue(arrayString, i, false);
    result.push(value);
    i = newStartFrom;
  }
  return [result, i];
}
function parsePgArray(arrayString) {
  const [result] = parsePgNestedArray(arrayString, 1);
  return result;
}
function makePgArray(array) {
  return `{${array.map((item) => {
    if (Array.isArray(item)) {
      return makePgArray(item);
    }
    if (typeof item === "string") {
      return `"${item.replace(/\\/g, "\\\\").replace(/"/g, "\\\"")}"`;
    }
    return `${item}`;
  }).join(",")}}`;
}

// node_modules/drizzle-orm/pg-core/columns/common.js
class PgColumnBuilder extends ColumnBuilder {
  foreignKeyConfigs = [];
  static [entityKind] = "PgColumnBuilder";
  array(size) {
    return new PgArrayBuilder(this.config.name, this, size);
  }
  references(ref, actions = {}) {
    this.foreignKeyConfigs.push({ ref, actions });
    return this;
  }
  unique(name, config) {
    this.config.isUnique = true;
    this.config.uniqueName = name;
    this.config.uniqueType = config?.nulls;
    return this;
  }
  generatedAlwaysAs(as) {
    this.config.generated = {
      as,
      type: "always",
      mode: "stored"
    };
    return this;
  }
  buildForeignKeys(column, table) {
    return this.foreignKeyConfigs.map(({ ref, actions }) => {
      return iife((ref2, actions2) => {
        const builder = new ForeignKeyBuilder(() => {
          const foreignColumn = ref2();
          return { columns: [column], foreignColumns: [foreignColumn] };
        });
        if (actions2.onUpdate) {
          builder.onUpdate(actions2.onUpdate);
        }
        if (actions2.onDelete) {
          builder.onDelete(actions2.onDelete);
        }
        return builder.build(table);
      }, ref, actions);
    });
  }
  buildExtraConfigColumn(table) {
    return new ExtraConfigColumn(table, this.config);
  }
}

class PgColumn extends Column {
  constructor(table, config) {
    if (!config.uniqueName) {
      config.uniqueName = uniqueKeyName(table, [config.name]);
    }
    super(table, config);
    this.table = table;
  }
  static [entityKind] = "PgColumn";
}

class ExtraConfigColumn extends PgColumn {
  static [entityKind] = "ExtraConfigColumn";
  getSQLType() {
    return this.getSQLType();
  }
  indexConfig = {
    order: this.config.order ?? "asc",
    nulls: this.config.nulls ?? "last",
    opClass: this.config.opClass
  };
  defaultConfig = {
    order: "asc",
    nulls: "last",
    opClass: undefined
  };
  asc() {
    this.indexConfig.order = "asc";
    return this;
  }
  desc() {
    this.indexConfig.order = "desc";
    return this;
  }
  nullsFirst() {
    this.indexConfig.nulls = "first";
    return this;
  }
  nullsLast() {
    this.indexConfig.nulls = "last";
    return this;
  }
  op(opClass) {
    this.indexConfig.opClass = opClass;
    return this;
  }
}
class PgArrayBuilder extends PgColumnBuilder {
  static [entityKind] = "PgArrayBuilder";
  constructor(name, baseBuilder, size) {
    super(name, "array", "PgArray");
    this.config.baseBuilder = baseBuilder;
    this.config.size = size;
  }
  build(table) {
    const baseColumn = this.config.baseBuilder.build(table);
    return new PgArray(table, this.config, baseColumn);
  }
}

class PgArray extends PgColumn {
  constructor(table, config, baseColumn, range) {
    super(table, config);
    this.baseColumn = baseColumn;
    this.range = range;
    this.size = config.size;
  }
  size;
  static [entityKind] = "PgArray";
  getSQLType() {
    return `${this.baseColumn.getSQLType()}[${typeof this.size === "number" ? this.size : ""}]`;
  }
  mapFromDriverValue(value) {
    if (typeof value === "string") {
      value = parsePgArray(value);
    }
    return value.map((v) => this.baseColumn.mapFromDriverValue(v));
  }
  mapToDriverValue(value, isNestedArray = false) {
    const a = value.map((v) => v === null ? null : is(this.baseColumn, PgArray) ? this.baseColumn.mapToDriverValue(v, true) : this.baseColumn.mapToDriverValue(v));
    if (isNestedArray)
      return a;
    return makePgArray(a);
  }
}

// node_modules/drizzle-orm/pg-core/columns/enum.js
class PgEnumObjectColumnBuilder extends PgColumnBuilder {
  static [entityKind] = "PgEnumObjectColumnBuilder";
  constructor(name, enumInstance) {
    super(name, "string", "PgEnumObjectColumn");
    this.config.enum = enumInstance;
  }
  build(table) {
    return new PgEnumObjectColumn(table, this.config);
  }
}

class PgEnumObjectColumn extends PgColumn {
  static [entityKind] = "PgEnumObjectColumn";
  enum;
  enumValues = this.config.enum.enumValues;
  constructor(table, config) {
    super(table, config);
    this.enum = config.enum;
  }
  getSQLType() {
    return this.enum.enumName;
  }
}
var isPgEnumSym = Symbol.for("drizzle:isPgEnum");
function isPgEnum(obj) {
  return !!obj && typeof obj === "function" && isPgEnumSym in obj && obj[isPgEnumSym] === true;
}

class PgEnumColumnBuilder extends PgColumnBuilder {
  static [entityKind] = "PgEnumColumnBuilder";
  constructor(name, enumInstance) {
    super(name, "string", "PgEnumColumn");
    this.config.enum = enumInstance;
  }
  build(table) {
    return new PgEnumColumn(table, this.config);
  }
}

class PgEnumColumn extends PgColumn {
  static [entityKind] = "PgEnumColumn";
  enum = this.config.enum;
  enumValues = this.config.enum.enumValues;
  constructor(table, config) {
    super(table, config);
    this.enum = config.enum;
  }
  getSQLType() {
    return this.enum.enumName;
  }
}
function pgEnumWithSchema(enumName, values, schema) {
  const enumInstance = Object.assign((name) => new PgEnumColumnBuilder(name ?? "", enumInstance), {
    enumName,
    enumValues: values,
    schema,
    [isPgEnumSym]: true
  });
  return enumInstance;
}
function pgEnumObjectWithSchema(enumName, values, schema) {
  const enumInstance = Object.assign((name) => new PgEnumObjectColumnBuilder(name ?? "", enumInstance), {
    enumName,
    enumValues: Object.values(values),
    schema,
    [isPgEnumSym]: true
  });
  return enumInstance;
}

// node_modules/drizzle-orm/subquery.js
class Subquery {
  static [entityKind] = "Subquery";
  constructor(sql, fields, alias, isWith = false, usedTables = []) {
    this._ = {
      brand: "Subquery",
      sql,
      selectedFields: fields,
      alias,
      isWith,
      usedTables
    };
  }
}

class WithSubquery extends Subquery {
  static [entityKind] = "WithSubquery";
}

// node_modules/drizzle-orm/version.js
var version = "0.45.2";

// node_modules/drizzle-orm/tracing.js
var otel;
var rawTracer;
var tracer = {
  startActiveSpan(name, fn) {
    if (!otel) {
      return fn();
    }
    if (!rawTracer) {
      rawTracer = otel.trace.getTracer("drizzle-orm", version);
    }
    return iife((otel2, rawTracer2) => rawTracer2.startActiveSpan(name, (span) => {
      try {
        return fn(span);
      } catch (e) {
        span.setStatus({
          code: otel2.SpanStatusCode.ERROR,
          message: e instanceof Error ? e.message : "Unknown error"
        });
        throw e;
      } finally {
        span.end();
      }
    }), otel, rawTracer);
  }
};

// node_modules/drizzle-orm/view-common.js
var ViewBaseConfig = Symbol.for("drizzle:ViewBaseConfig");

// node_modules/drizzle-orm/table.js
var Schema = Symbol.for("drizzle:Schema");
var Columns = Symbol.for("drizzle:Columns");
var ExtraConfigColumns = Symbol.for("drizzle:ExtraConfigColumns");
var OriginalName = Symbol.for("drizzle:OriginalName");
var BaseName = Symbol.for("drizzle:BaseName");
var IsAlias = Symbol.for("drizzle:IsAlias");
var ExtraConfigBuilder = Symbol.for("drizzle:ExtraConfigBuilder");
var IsDrizzleTable = Symbol.for("drizzle:IsDrizzleTable");

class Table {
  static [entityKind] = "Table";
  static Symbol = {
    Name: TableName,
    Schema,
    OriginalName,
    Columns,
    ExtraConfigColumns,
    BaseName,
    IsAlias,
    ExtraConfigBuilder
  };
  [TableName];
  [OriginalName];
  [Schema];
  [Columns];
  [ExtraConfigColumns];
  [BaseName];
  [IsAlias] = false;
  [IsDrizzleTable] = true;
  [ExtraConfigBuilder] = undefined;
  constructor(name, schema, baseName) {
    this[TableName] = this[OriginalName] = name;
    this[Schema] = schema;
    this[BaseName] = baseName;
  }
}
function getTableName(table) {
  return table[TableName];
}
function getTableUniqueName(table) {
  return `${table[Schema] ?? "public"}.${table[TableName]}`;
}

// node_modules/drizzle-orm/sql/sql.js
function isSQLWrapper(value) {
  return value !== null && value !== undefined && typeof value.getSQL === "function";
}
function mergeQueries(queries) {
  const result = { sql: "", params: [] };
  for (const query of queries) {
    result.sql += query.sql;
    result.params.push(...query.params);
    if (query.typings?.length) {
      if (!result.typings) {
        result.typings = [];
      }
      result.typings.push(...query.typings);
    }
  }
  return result;
}

class StringChunk {
  static [entityKind] = "StringChunk";
  value;
  constructor(value) {
    this.value = Array.isArray(value) ? value : [value];
  }
  getSQL() {
    return new SQL([this]);
  }
}

class SQL {
  constructor(queryChunks) {
    this.queryChunks = queryChunks;
    for (const chunk of queryChunks) {
      if (is(chunk, Table)) {
        const schemaName = chunk[Table.Symbol.Schema];
        this.usedTables.push(schemaName === undefined ? chunk[Table.Symbol.Name] : schemaName + "." + chunk[Table.Symbol.Name]);
      }
    }
  }
  static [entityKind] = "SQL";
  decoder = noopDecoder;
  shouldInlineParams = false;
  usedTables = [];
  append(query) {
    this.queryChunks.push(...query.queryChunks);
    return this;
  }
  toQuery(config) {
    return tracer.startActiveSpan("drizzle.buildSQL", (span) => {
      const query = this.buildQueryFromSourceParams(this.queryChunks, config);
      span?.setAttributes({
        "drizzle.query.text": query.sql,
        "drizzle.query.params": JSON.stringify(query.params)
      });
      return query;
    });
  }
  buildQueryFromSourceParams(chunks, _config) {
    const config = Object.assign({}, _config, {
      inlineParams: _config.inlineParams || this.shouldInlineParams,
      paramStartIndex: _config.paramStartIndex || { value: 0 }
    });
    const {
      casing,
      escapeName,
      escapeParam,
      prepareTyping,
      inlineParams,
      paramStartIndex
    } = config;
    return mergeQueries(chunks.map((chunk) => {
      if (is(chunk, StringChunk)) {
        return { sql: chunk.value.join(""), params: [] };
      }
      if (is(chunk, Name)) {
        return { sql: escapeName(chunk.value), params: [] };
      }
      if (chunk === undefined) {
        return { sql: "", params: [] };
      }
      if (Array.isArray(chunk)) {
        const result = [new StringChunk("(")];
        for (const [i, p] of chunk.entries()) {
          result.push(p);
          if (i < chunk.length - 1) {
            result.push(new StringChunk(", "));
          }
        }
        result.push(new StringChunk(")"));
        return this.buildQueryFromSourceParams(result, config);
      }
      if (is(chunk, SQL)) {
        return this.buildQueryFromSourceParams(chunk.queryChunks, {
          ...config,
          inlineParams: inlineParams || chunk.shouldInlineParams
        });
      }
      if (is(chunk, Table)) {
        const schemaName = chunk[Table.Symbol.Schema];
        const tableName = chunk[Table.Symbol.Name];
        return {
          sql: schemaName === undefined || chunk[IsAlias] ? escapeName(tableName) : escapeName(schemaName) + "." + escapeName(tableName),
          params: []
        };
      }
      if (is(chunk, Column)) {
        const columnName = casing.getColumnCasing(chunk);
        if (_config.invokeSource === "indexes") {
          return { sql: escapeName(columnName), params: [] };
        }
        const schemaName = chunk.table[Table.Symbol.Schema];
        return {
          sql: chunk.table[IsAlias] || schemaName === undefined ? escapeName(chunk.table[Table.Symbol.Name]) + "." + escapeName(columnName) : escapeName(schemaName) + "." + escapeName(chunk.table[Table.Symbol.Name]) + "." + escapeName(columnName),
          params: []
        };
      }
      if (is(chunk, View)) {
        const schemaName = chunk[ViewBaseConfig].schema;
        const viewName = chunk[ViewBaseConfig].name;
        return {
          sql: schemaName === undefined || chunk[ViewBaseConfig].isAlias ? escapeName(viewName) : escapeName(schemaName) + "." + escapeName(viewName),
          params: []
        };
      }
      if (is(chunk, Param)) {
        if (is(chunk.value, Placeholder)) {
          return { sql: escapeParam(paramStartIndex.value++, chunk), params: [chunk], typings: ["none"] };
        }
        const mappedValue = chunk.value === null ? null : chunk.encoder.mapToDriverValue(chunk.value);
        if (is(mappedValue, SQL)) {
          return this.buildQueryFromSourceParams([mappedValue], config);
        }
        if (inlineParams) {
          return { sql: this.mapInlineParam(mappedValue, config), params: [] };
        }
        let typings = ["none"];
        if (prepareTyping) {
          typings = [prepareTyping(chunk.encoder)];
        }
        return { sql: escapeParam(paramStartIndex.value++, mappedValue), params: [mappedValue], typings };
      }
      if (is(chunk, Placeholder)) {
        return { sql: escapeParam(paramStartIndex.value++, chunk), params: [chunk], typings: ["none"] };
      }
      if (is(chunk, SQL.Aliased) && chunk.fieldAlias !== undefined) {
        return { sql: escapeName(chunk.fieldAlias), params: [] };
      }
      if (is(chunk, Subquery)) {
        if (chunk._.isWith) {
          return { sql: escapeName(chunk._.alias), params: [] };
        }
        return this.buildQueryFromSourceParams([
          new StringChunk("("),
          chunk._.sql,
          new StringChunk(") "),
          new Name(chunk._.alias)
        ], config);
      }
      if (isPgEnum(chunk)) {
        if (chunk.schema) {
          return { sql: escapeName(chunk.schema) + "." + escapeName(chunk.enumName), params: [] };
        }
        return { sql: escapeName(chunk.enumName), params: [] };
      }
      if (isSQLWrapper(chunk)) {
        if (chunk.shouldOmitSQLParens?.()) {
          return this.buildQueryFromSourceParams([chunk.getSQL()], config);
        }
        return this.buildQueryFromSourceParams([
          new StringChunk("("),
          chunk.getSQL(),
          new StringChunk(")")
        ], config);
      }
      if (inlineParams) {
        return { sql: this.mapInlineParam(chunk, config), params: [] };
      }
      return { sql: escapeParam(paramStartIndex.value++, chunk), params: [chunk], typings: ["none"] };
    }));
  }
  mapInlineParam(chunk, { escapeString }) {
    if (chunk === null) {
      return "null";
    }
    if (typeof chunk === "number" || typeof chunk === "boolean") {
      return chunk.toString();
    }
    if (typeof chunk === "string") {
      return escapeString(chunk);
    }
    if (typeof chunk === "object") {
      const mappedValueAsString = chunk.toString();
      if (mappedValueAsString === "[object Object]") {
        return escapeString(JSON.stringify(chunk));
      }
      return escapeString(mappedValueAsString);
    }
    throw new Error("Unexpected param value: " + chunk);
  }
  getSQL() {
    return this;
  }
  as(alias) {
    if (alias === undefined) {
      return this;
    }
    return new SQL.Aliased(this, alias);
  }
  mapWith(decoder) {
    this.decoder = typeof decoder === "function" ? { mapFromDriverValue: decoder } : decoder;
    return this;
  }
  inlineParams() {
    this.shouldInlineParams = true;
    return this;
  }
  if(condition) {
    return condition ? this : undefined;
  }
}

class Name {
  constructor(value) {
    this.value = value;
  }
  static [entityKind] = "Name";
  brand;
  getSQL() {
    return new SQL([this]);
  }
}
function isDriverValueEncoder(value) {
  return typeof value === "object" && value !== null && "mapToDriverValue" in value && typeof value.mapToDriverValue === "function";
}
var noopDecoder = {
  mapFromDriverValue: (value) => value
};
var noopEncoder = {
  mapToDriverValue: (value) => value
};
var noopMapper = {
  ...noopDecoder,
  ...noopEncoder
};

class Param {
  constructor(value, encoder = noopEncoder) {
    this.value = value;
    this.encoder = encoder;
  }
  static [entityKind] = "Param";
  brand;
  getSQL() {
    return new SQL([this]);
  }
}
function sql(strings, ...params) {
  const queryChunks = [];
  if (params.length > 0 || strings.length > 0 && strings[0] !== "") {
    queryChunks.push(new StringChunk(strings[0]));
  }
  for (const [paramIndex, param2] of params.entries()) {
    queryChunks.push(param2, new StringChunk(strings[paramIndex + 1]));
  }
  return new SQL(queryChunks);
}
((sql2) => {
  function empty() {
    return new SQL([]);
  }
  sql2.empty = empty;
  function fromList(list) {
    return new SQL(list);
  }
  sql2.fromList = fromList;
  function raw(str) {
    return new SQL([new StringChunk(str)]);
  }
  sql2.raw = raw;
  function join(chunks, separator) {
    const result = [];
    for (const [i, chunk] of chunks.entries()) {
      if (i > 0 && separator !== undefined) {
        result.push(separator);
      }
      result.push(chunk);
    }
    return new SQL(result);
  }
  sql2.join = join;
  function identifier(value) {
    return new Name(value);
  }
  sql2.identifier = identifier;
  function placeholder2(name2) {
    return new Placeholder(name2);
  }
  sql2.placeholder = placeholder2;
  function param2(value, encoder) {
    return new Param(value, encoder);
  }
  sql2.param = param2;
})(sql || (sql = {}));
((SQL2) => {

  class Aliased {
    constructor(sql2, fieldAlias) {
      this.sql = sql2;
      this.fieldAlias = fieldAlias;
    }
    static [entityKind] = "SQL.Aliased";
    isSelectionField = false;
    getSQL() {
      return this.sql;
    }
    clone() {
      return new Aliased(this.sql, this.fieldAlias);
    }
  }
  SQL2.Aliased = Aliased;
})(SQL || (SQL = {}));

class Placeholder {
  constructor(name2) {
    this.name = name2;
  }
  static [entityKind] = "Placeholder";
  getSQL() {
    return new SQL([this]);
  }
}
function fillPlaceholders(params, values) {
  return params.map((p) => {
    if (is(p, Placeholder)) {
      if (!(p.name in values)) {
        throw new Error(`No value for placeholder "${p.name}" was provided`);
      }
      return values[p.name];
    }
    if (is(p, Param) && is(p.value, Placeholder)) {
      if (!(p.value.name in values)) {
        throw new Error(`No value for placeholder "${p.value.name}" was provided`);
      }
      return p.encoder.mapToDriverValue(values[p.value.name]);
    }
    return p;
  });
}
var IsDrizzleView = Symbol.for("drizzle:IsDrizzleView");

class View {
  static [entityKind] = "View";
  [ViewBaseConfig];
  [IsDrizzleView] = true;
  constructor({ name: name2, schema, selectedFields, query }) {
    this[ViewBaseConfig] = {
      name: name2,
      originalName: name2,
      schema,
      selectedFields,
      query,
      isExisting: !query,
      isAlias: false
    };
  }
  getSQL() {
    return new SQL([this]);
  }
}
Column.prototype.getSQL = function() {
  return new SQL([this]);
};
Table.prototype.getSQL = function() {
  return new SQL([this]);
};
Subquery.prototype.getSQL = function() {
  return new SQL([this]);
};

// node_modules/drizzle-orm/alias.js
class ColumnAliasProxyHandler {
  constructor(table) {
    this.table = table;
  }
  static [entityKind] = "ColumnAliasProxyHandler";
  get(columnObj, prop) {
    if (prop === "table") {
      return this.table;
    }
    return columnObj[prop];
  }
}

class TableAliasProxyHandler {
  constructor(alias, replaceOriginalName) {
    this.alias = alias;
    this.replaceOriginalName = replaceOriginalName;
  }
  static [entityKind] = "TableAliasProxyHandler";
  get(target, prop) {
    if (prop === Table.Symbol.IsAlias) {
      return true;
    }
    if (prop === Table.Symbol.Name) {
      return this.alias;
    }
    if (this.replaceOriginalName && prop === Table.Symbol.OriginalName) {
      return this.alias;
    }
    if (prop === ViewBaseConfig) {
      return {
        ...target[ViewBaseConfig],
        name: this.alias,
        isAlias: true
      };
    }
    if (prop === Table.Symbol.Columns) {
      const columns = target[Table.Symbol.Columns];
      if (!columns) {
        return columns;
      }
      const proxiedColumns = {};
      Object.keys(columns).map((key) => {
        proxiedColumns[key] = new Proxy(columns[key], new ColumnAliasProxyHandler(new Proxy(target, this)));
      });
      return proxiedColumns;
    }
    const value = target[prop];
    if (is(value, Column)) {
      return new Proxy(value, new ColumnAliasProxyHandler(new Proxy(target, this)));
    }
    return value;
  }
}
function aliasedTable(table, tableAlias) {
  return new Proxy(table, new TableAliasProxyHandler(tableAlias, false));
}
function aliasedTableColumn(column, tableAlias) {
  return new Proxy(column, new ColumnAliasProxyHandler(new Proxy(column.table, new TableAliasProxyHandler(tableAlias, false))));
}
function mapColumnsInAliasedSQLToAlias(query, alias) {
  return new SQL.Aliased(mapColumnsInSQLToAlias(query.sql, alias), query.fieldAlias);
}
function mapColumnsInSQLToAlias(query, alias) {
  return sql.join(query.queryChunks.map((c) => {
    if (is(c, Column)) {
      return aliasedTableColumn(c, alias);
    }
    if (is(c, SQL)) {
      return mapColumnsInSQLToAlias(c, alias);
    }
    if (is(c, SQL.Aliased)) {
      return mapColumnsInAliasedSQLToAlias(c, alias);
    }
    return c;
  }));
}

// node_modules/drizzle-orm/selection-proxy.js
class SelectionProxyHandler {
  static [entityKind] = "SelectionProxyHandler";
  config;
  constructor(config) {
    this.config = { ...config };
  }
  get(subquery, prop) {
    if (prop === "_") {
      return {
        ...subquery["_"],
        selectedFields: new Proxy(subquery._.selectedFields, this)
      };
    }
    if (prop === ViewBaseConfig) {
      return {
        ...subquery[ViewBaseConfig],
        selectedFields: new Proxy(subquery[ViewBaseConfig].selectedFields, this)
      };
    }
    if (typeof prop === "symbol") {
      return subquery[prop];
    }
    const columns = is(subquery, Subquery) ? subquery._.selectedFields : is(subquery, View) ? subquery[ViewBaseConfig].selectedFields : subquery;
    const value = columns[prop];
    if (is(value, SQL.Aliased)) {
      if (this.config.sqlAliasedBehavior === "sql" && !value.isSelectionField) {
        return value.sql;
      }
      const newValue = value.clone();
      newValue.isSelectionField = true;
      return newValue;
    }
    if (is(value, SQL)) {
      if (this.config.sqlBehavior === "sql") {
        return value;
      }
      throw new Error(`You tried to reference "${prop}" field from a subquery, which is a raw SQL field, but it doesn't have an alias declared. Please add an alias to the field using ".as('alias')" method.`);
    }
    if (is(value, Column)) {
      if (this.config.alias) {
        return new Proxy(value, new ColumnAliasProxyHandler(new Proxy(value.table, new TableAliasProxyHandler(this.config.alias, this.config.replaceOriginalName ?? false))));
      }
      return value;
    }
    if (typeof value !== "object" || value === null) {
      return value;
    }
    return new Proxy(value, new SelectionProxyHandler(this.config));
  }
}

// node_modules/drizzle-orm/utils.js
function mapResultRow(columns, row, joinsNotNullableMap) {
  const nullifyMap = {};
  const result = columns.reduce((result2, { path, field }, columnIndex) => {
    let decoder;
    if (is(field, Column)) {
      decoder = field;
    } else if (is(field, SQL)) {
      decoder = field.decoder;
    } else if (is(field, Subquery)) {
      decoder = field._.sql.decoder;
    } else {
      decoder = field.sql.decoder;
    }
    let node = result2;
    for (const [pathChunkIndex, pathChunk] of path.entries()) {
      if (pathChunkIndex < path.length - 1) {
        if (!(pathChunk in node)) {
          node[pathChunk] = {};
        }
        node = node[pathChunk];
      } else {
        const rawValue = row[columnIndex];
        const value = node[pathChunk] = rawValue === null ? null : decoder.mapFromDriverValue(rawValue);
        if (joinsNotNullableMap && is(field, Column) && path.length === 2) {
          const objectName = path[0];
          if (!(objectName in nullifyMap)) {
            nullifyMap[objectName] = value === null ? getTableName(field.table) : false;
          } else if (typeof nullifyMap[objectName] === "string" && nullifyMap[objectName] !== getTableName(field.table)) {
            nullifyMap[objectName] = false;
          }
        }
      }
    }
    return result2;
  }, {});
  if (joinsNotNullableMap && Object.keys(nullifyMap).length > 0) {
    for (const [objectName, tableName] of Object.entries(nullifyMap)) {
      if (typeof tableName === "string" && !joinsNotNullableMap[tableName]) {
        result[objectName] = null;
      }
    }
  }
  return result;
}
function orderSelectedFields(fields, pathPrefix) {
  return Object.entries(fields).reduce((result, [name, field]) => {
    if (typeof name !== "string") {
      return result;
    }
    const newPath = pathPrefix ? [...pathPrefix, name] : [name];
    if (is(field, Column) || is(field, SQL) || is(field, SQL.Aliased) || is(field, Subquery)) {
      result.push({ path: newPath, field });
    } else if (is(field, Table)) {
      result.push(...orderSelectedFields(field[Table.Symbol.Columns], newPath));
    } else {
      result.push(...orderSelectedFields(field, newPath));
    }
    return result;
  }, []);
}
function haveSameKeys(left, right) {
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) {
    return false;
  }
  for (const [index, key] of leftKeys.entries()) {
    if (key !== rightKeys[index]) {
      return false;
    }
  }
  return true;
}
function mapUpdateSet(table, values) {
  const entries = Object.entries(values).filter(([, value]) => value !== undefined).map(([key, value]) => {
    if (is(value, SQL) || is(value, Column)) {
      return [key, value];
    } else {
      return [key, new Param(value, table[Table.Symbol.Columns][key])];
    }
  });
  if (entries.length === 0) {
    throw new Error("No values to set");
  }
  return Object.fromEntries(entries);
}
function applyMixins(baseClass, extendedClasses) {
  for (const extendedClass of extendedClasses) {
    for (const name of Object.getOwnPropertyNames(extendedClass.prototype)) {
      if (name === "constructor")
        continue;
      Object.defineProperty(baseClass.prototype, name, Object.getOwnPropertyDescriptor(extendedClass.prototype, name) || /* @__PURE__ */ Object.create(null));
    }
  }
}
function getTableColumns(table) {
  return table[Table.Symbol.Columns];
}
function getTableLikeName(table) {
  return is(table, Subquery) ? table._.alias : is(table, View) ? table[ViewBaseConfig].name : is(table, SQL) ? undefined : table[Table.Symbol.IsAlias] ? table[Table.Symbol.Name] : table[Table.Symbol.BaseName];
}
function getColumnNameAndConfig(a, b) {
  return {
    name: typeof a === "string" && a.length > 0 ? a : "",
    config: typeof a === "object" ? a : b
  };
}
function isConfig(data) {
  if (typeof data !== "object" || data === null)
    return false;
  if (data.constructor.name !== "Object")
    return false;
  if ("logger" in data) {
    const type = typeof data["logger"];
    if (type !== "boolean" && (type !== "object" || typeof data["logger"]["logQuery"] !== "function") && type !== "undefined")
      return false;
    return true;
  }
  if ("schema" in data) {
    const type = typeof data["schema"];
    if (type !== "object" && type !== "undefined")
      return false;
    return true;
  }
  if ("casing" in data) {
    const type = typeof data["casing"];
    if (type !== "string" && type !== "undefined")
      return false;
    return true;
  }
  if ("mode" in data) {
    if (data["mode"] !== "default" || data["mode"] !== "planetscale" || data["mode"] !== undefined)
      return false;
    return true;
  }
  if ("connection" in data) {
    const type = typeof data["connection"];
    if (type !== "string" && type !== "object" && type !== "undefined")
      return false;
    return true;
  }
  if ("client" in data) {
    const type = typeof data["client"];
    if (type !== "object" && type !== "function" && type !== "undefined")
      return false;
    return true;
  }
  if (Object.keys(data).length === 0)
    return true;
  return false;
}
var textDecoder = typeof TextDecoder === "undefined" ? null : new TextDecoder;

// node_modules/drizzle-orm/pg-core/columns/int.common.js
class PgIntColumnBaseBuilder extends PgColumnBuilder {
  static [entityKind] = "PgIntColumnBaseBuilder";
  generatedAlwaysAsIdentity(sequence) {
    if (sequence) {
      const { name, ...options } = sequence;
      this.config.generatedIdentity = {
        type: "always",
        sequenceName: name,
        sequenceOptions: options
      };
    } else {
      this.config.generatedIdentity = {
        type: "always"
      };
    }
    this.config.hasDefault = true;
    this.config.notNull = true;
    return this;
  }
  generatedByDefaultAsIdentity(sequence) {
    if (sequence) {
      const { name, ...options } = sequence;
      this.config.generatedIdentity = {
        type: "byDefault",
        sequenceName: name,
        sequenceOptions: options
      };
    } else {
      this.config.generatedIdentity = {
        type: "byDefault"
      };
    }
    this.config.hasDefault = true;
    this.config.notNull = true;
    return this;
  }
}

// node_modules/drizzle-orm/pg-core/columns/bigint.js
class PgBigInt53Builder extends PgIntColumnBaseBuilder {
  static [entityKind] = "PgBigInt53Builder";
  constructor(name) {
    super(name, "number", "PgBigInt53");
  }
  build(table) {
    return new PgBigInt53(table, this.config);
  }
}

class PgBigInt53 extends PgColumn {
  static [entityKind] = "PgBigInt53";
  getSQLType() {
    return "bigint";
  }
  mapFromDriverValue(value) {
    if (typeof value === "number") {
      return value;
    }
    return Number(value);
  }
}

class PgBigInt64Builder extends PgIntColumnBaseBuilder {
  static [entityKind] = "PgBigInt64Builder";
  constructor(name) {
    super(name, "bigint", "PgBigInt64");
  }
  build(table) {
    return new PgBigInt64(table, this.config);
  }
}

class PgBigInt64 extends PgColumn {
  static [entityKind] = "PgBigInt64";
  getSQLType() {
    return "bigint";
  }
  mapFromDriverValue(value) {
    return BigInt(value);
  }
}
function bigint(a, b) {
  const { name, config } = getColumnNameAndConfig(a, b);
  if (config.mode === "number") {
    return new PgBigInt53Builder(name);
  }
  return new PgBigInt64Builder(name);
}

// node_modules/drizzle-orm/pg-core/columns/bigserial.js
class PgBigSerial53Builder extends PgColumnBuilder {
  static [entityKind] = "PgBigSerial53Builder";
  constructor(name) {
    super(name, "number", "PgBigSerial53");
    this.config.hasDefault = true;
    this.config.notNull = true;
  }
  build(table) {
    return new PgBigSerial53(table, this.config);
  }
}

class PgBigSerial53 extends PgColumn {
  static [entityKind] = "PgBigSerial53";
  getSQLType() {
    return "bigserial";
  }
  mapFromDriverValue(value) {
    if (typeof value === "number") {
      return value;
    }
    return Number(value);
  }
}

class PgBigSerial64Builder extends PgColumnBuilder {
  static [entityKind] = "PgBigSerial64Builder";
  constructor(name) {
    super(name, "bigint", "PgBigSerial64");
    this.config.hasDefault = true;
  }
  build(table) {
    return new PgBigSerial64(table, this.config);
  }
}

class PgBigSerial64 extends PgColumn {
  static [entityKind] = "PgBigSerial64";
  getSQLType() {
    return "bigserial";
  }
  mapFromDriverValue(value) {
    return BigInt(value);
  }
}
function bigserial(a, b) {
  const { name, config } = getColumnNameAndConfig(a, b);
  if (config.mode === "number") {
    return new PgBigSerial53Builder(name);
  }
  return new PgBigSerial64Builder(name);
}

// node_modules/drizzle-orm/pg-core/columns/boolean.js
class PgBooleanBuilder extends PgColumnBuilder {
  static [entityKind] = "PgBooleanBuilder";
  constructor(name) {
    super(name, "boolean", "PgBoolean");
  }
  build(table) {
    return new PgBoolean(table, this.config);
  }
}

class PgBoolean extends PgColumn {
  static [entityKind] = "PgBoolean";
  getSQLType() {
    return "boolean";
  }
}
function boolean(name) {
  return new PgBooleanBuilder(name ?? "");
}

// node_modules/drizzle-orm/pg-core/columns/char.js
class PgCharBuilder extends PgColumnBuilder {
  static [entityKind] = "PgCharBuilder";
  constructor(name, config) {
    super(name, "string", "PgChar");
    this.config.length = config.length;
    this.config.enumValues = config.enum;
  }
  build(table) {
    return new PgChar(table, this.config);
  }
}

class PgChar extends PgColumn {
  static [entityKind] = "PgChar";
  length = this.config.length;
  enumValues = this.config.enumValues;
  getSQLType() {
    return this.length === undefined ? `char` : `char(${this.length})`;
  }
}
function char(a, b = {}) {
  const { name, config } = getColumnNameAndConfig(a, b);
  return new PgCharBuilder(name, config);
}

// node_modules/drizzle-orm/pg-core/columns/cidr.js
class PgCidrBuilder extends PgColumnBuilder {
  static [entityKind] = "PgCidrBuilder";
  constructor(name) {
    super(name, "string", "PgCidr");
  }
  build(table) {
    return new PgCidr(table, this.config);
  }
}

class PgCidr extends PgColumn {
  static [entityKind] = "PgCidr";
  getSQLType() {
    return "cidr";
  }
}
function cidr(name) {
  return new PgCidrBuilder(name ?? "");
}

// node_modules/drizzle-orm/pg-core/columns/custom.js
class PgCustomColumnBuilder extends PgColumnBuilder {
  static [entityKind] = "PgCustomColumnBuilder";
  constructor(name, fieldConfig, customTypeParams) {
    super(name, "custom", "PgCustomColumn");
    this.config.fieldConfig = fieldConfig;
    this.config.customTypeParams = customTypeParams;
  }
  build(table) {
    return new PgCustomColumn(table, this.config);
  }
}

class PgCustomColumn extends PgColumn {
  static [entityKind] = "PgCustomColumn";
  sqlName;
  mapTo;
  mapFrom;
  constructor(table, config) {
    super(table, config);
    this.sqlName = config.customTypeParams.dataType(config.fieldConfig);
    this.mapTo = config.customTypeParams.toDriver;
    this.mapFrom = config.customTypeParams.fromDriver;
  }
  getSQLType() {
    return this.sqlName;
  }
  mapFromDriverValue(value) {
    return typeof this.mapFrom === "function" ? this.mapFrom(value) : value;
  }
  mapToDriverValue(value) {
    return typeof this.mapTo === "function" ? this.mapTo(value) : value;
  }
}
function customType(customTypeParams) {
  return (a, b) => {
    const { name, config } = getColumnNameAndConfig(a, b);
    return new PgCustomColumnBuilder(name, config, customTypeParams);
  };
}

// node_modules/drizzle-orm/pg-core/columns/date.common.js
class PgDateColumnBaseBuilder extends PgColumnBuilder {
  static [entityKind] = "PgDateColumnBaseBuilder";
  defaultNow() {
    return this.default(sql`now()`);
  }
}

// node_modules/drizzle-orm/pg-core/columns/date.js
class PgDateBuilder extends PgDateColumnBaseBuilder {
  static [entityKind] = "PgDateBuilder";
  constructor(name) {
    super(name, "date", "PgDate");
  }
  build(table) {
    return new PgDate(table, this.config);
  }
}

class PgDate extends PgColumn {
  static [entityKind] = "PgDate";
  getSQLType() {
    return "date";
  }
  mapFromDriverValue(value) {
    if (typeof value === "string")
      return new Date(value);
    return value;
  }
  mapToDriverValue(value) {
    return value.toISOString();
  }
}

class PgDateStringBuilder extends PgDateColumnBaseBuilder {
  static [entityKind] = "PgDateStringBuilder";
  constructor(name) {
    super(name, "string", "PgDateString");
  }
  build(table) {
    return new PgDateString(table, this.config);
  }
}

class PgDateString extends PgColumn {
  static [entityKind] = "PgDateString";
  getSQLType() {
    return "date";
  }
  mapFromDriverValue(value) {
    if (typeof value === "string")
      return value;
    return value.toISOString().slice(0, -14);
  }
}
function date(a, b) {
  const { name, config } = getColumnNameAndConfig(a, b);
  if (config?.mode === "date") {
    return new PgDateBuilder(name);
  }
  return new PgDateStringBuilder(name);
}

// node_modules/drizzle-orm/pg-core/columns/double-precision.js
class PgDoublePrecisionBuilder extends PgColumnBuilder {
  static [entityKind] = "PgDoublePrecisionBuilder";
  constructor(name) {
    super(name, "number", "PgDoublePrecision");
  }
  build(table) {
    return new PgDoublePrecision(table, this.config);
  }
}

class PgDoublePrecision extends PgColumn {
  static [entityKind] = "PgDoublePrecision";
  getSQLType() {
    return "double precision";
  }
  mapFromDriverValue(value) {
    if (typeof value === "string") {
      return Number.parseFloat(value);
    }
    return value;
  }
}
function doublePrecision(name) {
  return new PgDoublePrecisionBuilder(name ?? "");
}

// node_modules/drizzle-orm/pg-core/columns/inet.js
class PgInetBuilder extends PgColumnBuilder {
  static [entityKind] = "PgInetBuilder";
  constructor(name) {
    super(name, "string", "PgInet");
  }
  build(table) {
    return new PgInet(table, this.config);
  }
}

class PgInet extends PgColumn {
  static [entityKind] = "PgInet";
  getSQLType() {
    return "inet";
  }
}
function inet(name) {
  return new PgInetBuilder(name ?? "");
}

// node_modules/drizzle-orm/pg-core/columns/integer.js
class PgIntegerBuilder extends PgIntColumnBaseBuilder {
  static [entityKind] = "PgIntegerBuilder";
  constructor(name) {
    super(name, "number", "PgInteger");
  }
  build(table) {
    return new PgInteger(table, this.config);
  }
}

class PgInteger extends PgColumn {
  static [entityKind] = "PgInteger";
  getSQLType() {
    return "integer";
  }
  mapFromDriverValue(value) {
    if (typeof value === "string") {
      return Number.parseInt(value);
    }
    return value;
  }
}
function integer(name) {
  return new PgIntegerBuilder(name ?? "");
}

// node_modules/drizzle-orm/pg-core/columns/interval.js
class PgIntervalBuilder extends PgColumnBuilder {
  static [entityKind] = "PgIntervalBuilder";
  constructor(name, intervalConfig) {
    super(name, "string", "PgInterval");
    this.config.intervalConfig = intervalConfig;
  }
  build(table) {
    return new PgInterval(table, this.config);
  }
}

class PgInterval extends PgColumn {
  static [entityKind] = "PgInterval";
  fields = this.config.intervalConfig.fields;
  precision = this.config.intervalConfig.precision;
  getSQLType() {
    const fields = this.fields ? ` ${this.fields}` : "";
    const precision = this.precision ? `(${this.precision})` : "";
    return `interval${fields}${precision}`;
  }
}
function interval(a, b = {}) {
  const { name, config } = getColumnNameAndConfig(a, b);
  return new PgIntervalBuilder(name, config);
}

// node_modules/drizzle-orm/pg-core/columns/json.js
class PgJsonBuilder extends PgColumnBuilder {
  static [entityKind] = "PgJsonBuilder";
  constructor(name) {
    super(name, "json", "PgJson");
  }
  build(table) {
    return new PgJson(table, this.config);
  }
}

class PgJson extends PgColumn {
  static [entityKind] = "PgJson";
  constructor(table, config) {
    super(table, config);
  }
  getSQLType() {
    return "json";
  }
  mapToDriverValue(value) {
    return JSON.stringify(value);
  }
  mapFromDriverValue(value) {
    if (typeof value === "string") {
      try {
        return JSON.parse(value);
      } catch {
        return value;
      }
    }
    return value;
  }
}
function json(name) {
  return new PgJsonBuilder(name ?? "");
}

// node_modules/drizzle-orm/pg-core/columns/jsonb.js
class PgJsonbBuilder extends PgColumnBuilder {
  static [entityKind] = "PgJsonbBuilder";
  constructor(name) {
    super(name, "json", "PgJsonb");
  }
  build(table) {
    return new PgJsonb(table, this.config);
  }
}

class PgJsonb extends PgColumn {
  static [entityKind] = "PgJsonb";
  constructor(table, config) {
    super(table, config);
  }
  getSQLType() {
    return "jsonb";
  }
  mapToDriverValue(value) {
    return JSON.stringify(value);
  }
  mapFromDriverValue(value) {
    if (typeof value === "string") {
      try {
        return JSON.parse(value);
      } catch {
        return value;
      }
    }
    return value;
  }
}
function jsonb(name) {
  return new PgJsonbBuilder(name ?? "");
}

// node_modules/drizzle-orm/pg-core/columns/line.js
class PgLineBuilder extends PgColumnBuilder {
  static [entityKind] = "PgLineBuilder";
  constructor(name) {
    super(name, "array", "PgLine");
  }
  build(table) {
    return new PgLineTuple(table, this.config);
  }
}

class PgLineTuple extends PgColumn {
  static [entityKind] = "PgLine";
  getSQLType() {
    return "line";
  }
  mapFromDriverValue(value) {
    const [a, b, c] = value.slice(1, -1).split(",");
    return [Number.parseFloat(a), Number.parseFloat(b), Number.parseFloat(c)];
  }
  mapToDriverValue(value) {
    return `{${value[0]},${value[1]},${value[2]}}`;
  }
}

class PgLineABCBuilder extends PgColumnBuilder {
  static [entityKind] = "PgLineABCBuilder";
  constructor(name) {
    super(name, "json", "PgLineABC");
  }
  build(table) {
    return new PgLineABC(table, this.config);
  }
}

class PgLineABC extends PgColumn {
  static [entityKind] = "PgLineABC";
  getSQLType() {
    return "line";
  }
  mapFromDriverValue(value) {
    const [a, b, c] = value.slice(1, -1).split(",");
    return { a: Number.parseFloat(a), b: Number.parseFloat(b), c: Number.parseFloat(c) };
  }
  mapToDriverValue(value) {
    return `{${value.a},${value.b},${value.c}}`;
  }
}
function line(a, b) {
  const { name, config } = getColumnNameAndConfig(a, b);
  if (!config?.mode || config.mode === "tuple") {
    return new PgLineBuilder(name);
  }
  return new PgLineABCBuilder(name);
}

// node_modules/drizzle-orm/pg-core/columns/macaddr.js
class PgMacaddrBuilder extends PgColumnBuilder {
  static [entityKind] = "PgMacaddrBuilder";
  constructor(name) {
    super(name, "string", "PgMacaddr");
  }
  build(table) {
    return new PgMacaddr(table, this.config);
  }
}

class PgMacaddr extends PgColumn {
  static [entityKind] = "PgMacaddr";
  getSQLType() {
    return "macaddr";
  }
}
function macaddr(name) {
  return new PgMacaddrBuilder(name ?? "");
}

// node_modules/drizzle-orm/pg-core/columns/macaddr8.js
class PgMacaddr8Builder extends PgColumnBuilder {
  static [entityKind] = "PgMacaddr8Builder";
  constructor(name) {
    super(name, "string", "PgMacaddr8");
  }
  build(table) {
    return new PgMacaddr8(table, this.config);
  }
}

class PgMacaddr8 extends PgColumn {
  static [entityKind] = "PgMacaddr8";
  getSQLType() {
    return "macaddr8";
  }
}
function macaddr8(name) {
  return new PgMacaddr8Builder(name ?? "");
}

// node_modules/drizzle-orm/pg-core/columns/numeric.js
class PgNumericBuilder extends PgColumnBuilder {
  static [entityKind] = "PgNumericBuilder";
  constructor(name, precision, scale) {
    super(name, "string", "PgNumeric");
    this.config.precision = precision;
    this.config.scale = scale;
  }
  build(table) {
    return new PgNumeric(table, this.config);
  }
}

class PgNumeric extends PgColumn {
  static [entityKind] = "PgNumeric";
  precision;
  scale;
  constructor(table, config) {
    super(table, config);
    this.precision = config.precision;
    this.scale = config.scale;
  }
  mapFromDriverValue(value) {
    if (typeof value === "string")
      return value;
    return String(value);
  }
  getSQLType() {
    if (this.precision !== undefined && this.scale !== undefined) {
      return `numeric(${this.precision}, ${this.scale})`;
    } else if (this.precision === undefined) {
      return "numeric";
    } else {
      return `numeric(${this.precision})`;
    }
  }
}

class PgNumericNumberBuilder extends PgColumnBuilder {
  static [entityKind] = "PgNumericNumberBuilder";
  constructor(name, precision, scale) {
    super(name, "number", "PgNumericNumber");
    this.config.precision = precision;
    this.config.scale = scale;
  }
  build(table) {
    return new PgNumericNumber(table, this.config);
  }
}

class PgNumericNumber extends PgColumn {
  static [entityKind] = "PgNumericNumber";
  precision;
  scale;
  constructor(table, config) {
    super(table, config);
    this.precision = config.precision;
    this.scale = config.scale;
  }
  mapFromDriverValue(value) {
    if (typeof value === "number")
      return value;
    return Number(value);
  }
  mapToDriverValue = String;
  getSQLType() {
    if (this.precision !== undefined && this.scale !== undefined) {
      return `numeric(${this.precision}, ${this.scale})`;
    } else if (this.precision === undefined) {
      return "numeric";
    } else {
      return `numeric(${this.precision})`;
    }
  }
}

class PgNumericBigIntBuilder extends PgColumnBuilder {
  static [entityKind] = "PgNumericBigIntBuilder";
  constructor(name, precision, scale) {
    super(name, "bigint", "PgNumericBigInt");
    this.config.precision = precision;
    this.config.scale = scale;
  }
  build(table) {
    return new PgNumericBigInt(table, this.config);
  }
}

class PgNumericBigInt extends PgColumn {
  static [entityKind] = "PgNumericBigInt";
  precision;
  scale;
  constructor(table, config) {
    super(table, config);
    this.precision = config.precision;
    this.scale = config.scale;
  }
  mapFromDriverValue = BigInt;
  mapToDriverValue = String;
  getSQLType() {
    if (this.precision !== undefined && this.scale !== undefined) {
      return `numeric(${this.precision}, ${this.scale})`;
    } else if (this.precision === undefined) {
      return "numeric";
    } else {
      return `numeric(${this.precision})`;
    }
  }
}
function numeric(a, b) {
  const { name, config } = getColumnNameAndConfig(a, b);
  const mode = config?.mode;
  return mode === "number" ? new PgNumericNumberBuilder(name, config?.precision, config?.scale) : mode === "bigint" ? new PgNumericBigIntBuilder(name, config?.precision, config?.scale) : new PgNumericBuilder(name, config?.precision, config?.scale);
}

// node_modules/drizzle-orm/pg-core/columns/point.js
class PgPointTupleBuilder extends PgColumnBuilder {
  static [entityKind] = "PgPointTupleBuilder";
  constructor(name) {
    super(name, "array", "PgPointTuple");
  }
  build(table) {
    return new PgPointTuple(table, this.config);
  }
}

class PgPointTuple extends PgColumn {
  static [entityKind] = "PgPointTuple";
  getSQLType() {
    return "point";
  }
  mapFromDriverValue(value) {
    if (typeof value === "string") {
      const [x, y] = value.slice(1, -1).split(",");
      return [Number.parseFloat(x), Number.parseFloat(y)];
    }
    return [value.x, value.y];
  }
  mapToDriverValue(value) {
    return `(${value[0]},${value[1]})`;
  }
}

class PgPointObjectBuilder extends PgColumnBuilder {
  static [entityKind] = "PgPointObjectBuilder";
  constructor(name) {
    super(name, "json", "PgPointObject");
  }
  build(table) {
    return new PgPointObject(table, this.config);
  }
}

class PgPointObject extends PgColumn {
  static [entityKind] = "PgPointObject";
  getSQLType() {
    return "point";
  }
  mapFromDriverValue(value) {
    if (typeof value === "string") {
      const [x, y] = value.slice(1, -1).split(",");
      return { x: Number.parseFloat(x), y: Number.parseFloat(y) };
    }
    return value;
  }
  mapToDriverValue(value) {
    return `(${value.x},${value.y})`;
  }
}
function point(a, b) {
  const { name, config } = getColumnNameAndConfig(a, b);
  if (!config?.mode || config.mode === "tuple") {
    return new PgPointTupleBuilder(name);
  }
  return new PgPointObjectBuilder(name);
}

// node_modules/drizzle-orm/pg-core/columns/postgis_extension/utils.js
function hexToBytes(hex) {
  const bytes = [];
  for (let c = 0;c < hex.length; c += 2) {
    bytes.push(Number.parseInt(hex.slice(c, c + 2), 16));
  }
  return new Uint8Array(bytes);
}
function bytesToFloat64(bytes, offset) {
  const buffer = new ArrayBuffer(8);
  const view = new DataView(buffer);
  for (let i = 0;i < 8; i++) {
    view.setUint8(i, bytes[offset + i]);
  }
  return view.getFloat64(0, true);
}
function parseEWKB(hex) {
  const bytes = hexToBytes(hex);
  let offset = 0;
  const byteOrder = bytes[offset];
  offset += 1;
  const view = new DataView(bytes.buffer);
  const geomType = view.getUint32(offset, byteOrder === 1);
  offset += 4;
  let _srid;
  if (geomType & 536870912) {
    _srid = view.getUint32(offset, byteOrder === 1);
    offset += 4;
  }
  if ((geomType & 65535) === 1) {
    const x = bytesToFloat64(bytes, offset);
    offset += 8;
    const y = bytesToFloat64(bytes, offset);
    offset += 8;
    return [x, y];
  }
  throw new Error("Unsupported geometry type");
}

// node_modules/drizzle-orm/pg-core/columns/postgis_extension/geometry.js
class PgGeometryBuilder extends PgColumnBuilder {
  static [entityKind] = "PgGeometryBuilder";
  constructor(name) {
    super(name, "array", "PgGeometry");
  }
  build(table) {
    return new PgGeometry(table, this.config);
  }
}

class PgGeometry extends PgColumn {
  static [entityKind] = "PgGeometry";
  getSQLType() {
    return "geometry(point)";
  }
  mapFromDriverValue(value) {
    return parseEWKB(value);
  }
  mapToDriverValue(value) {
    return `point(${value[0]} ${value[1]})`;
  }
}

class PgGeometryObjectBuilder extends PgColumnBuilder {
  static [entityKind] = "PgGeometryObjectBuilder";
  constructor(name) {
    super(name, "json", "PgGeometryObject");
  }
  build(table) {
    return new PgGeometryObject(table, this.config);
  }
}

class PgGeometryObject extends PgColumn {
  static [entityKind] = "PgGeometryObject";
  getSQLType() {
    return "geometry(point)";
  }
  mapFromDriverValue(value) {
    const parsed = parseEWKB(value);
    return { x: parsed[0], y: parsed[1] };
  }
  mapToDriverValue(value) {
    return `point(${value.x} ${value.y})`;
  }
}
function geometry(a, b) {
  const { name, config } = getColumnNameAndConfig(a, b);
  if (!config?.mode || config.mode === "tuple") {
    return new PgGeometryBuilder(name);
  }
  return new PgGeometryObjectBuilder(name);
}

// node_modules/drizzle-orm/pg-core/columns/real.js
class PgRealBuilder extends PgColumnBuilder {
  static [entityKind] = "PgRealBuilder";
  constructor(name, length) {
    super(name, "number", "PgReal");
    this.config.length = length;
  }
  build(table) {
    return new PgReal(table, this.config);
  }
}

class PgReal extends PgColumn {
  static [entityKind] = "PgReal";
  constructor(table, config) {
    super(table, config);
  }
  getSQLType() {
    return "real";
  }
  mapFromDriverValue = (value) => {
    if (typeof value === "string") {
      return Number.parseFloat(value);
    }
    return value;
  };
}
function real(name) {
  return new PgRealBuilder(name ?? "");
}

// node_modules/drizzle-orm/pg-core/columns/serial.js
class PgSerialBuilder extends PgColumnBuilder {
  static [entityKind] = "PgSerialBuilder";
  constructor(name) {
    super(name, "number", "PgSerial");
    this.config.hasDefault = true;
    this.config.notNull = true;
  }
  build(table) {
    return new PgSerial(table, this.config);
  }
}

class PgSerial extends PgColumn {
  static [entityKind] = "PgSerial";
  getSQLType() {
    return "serial";
  }
}
function serial(name) {
  return new PgSerialBuilder(name ?? "");
}

// node_modules/drizzle-orm/pg-core/columns/smallint.js
class PgSmallIntBuilder extends PgIntColumnBaseBuilder {
  static [entityKind] = "PgSmallIntBuilder";
  constructor(name) {
    super(name, "number", "PgSmallInt");
  }
  build(table) {
    return new PgSmallInt(table, this.config);
  }
}

class PgSmallInt extends PgColumn {
  static [entityKind] = "PgSmallInt";
  getSQLType() {
    return "smallint";
  }
  mapFromDriverValue = (value) => {
    if (typeof value === "string") {
      return Number(value);
    }
    return value;
  };
}
function smallint(name) {
  return new PgSmallIntBuilder(name ?? "");
}

// node_modules/drizzle-orm/pg-core/columns/smallserial.js
class PgSmallSerialBuilder extends PgColumnBuilder {
  static [entityKind] = "PgSmallSerialBuilder";
  constructor(name) {
    super(name, "number", "PgSmallSerial");
    this.config.hasDefault = true;
    this.config.notNull = true;
  }
  build(table) {
    return new PgSmallSerial(table, this.config);
  }
}

class PgSmallSerial extends PgColumn {
  static [entityKind] = "PgSmallSerial";
  getSQLType() {
    return "smallserial";
  }
}
function smallserial(name) {
  return new PgSmallSerialBuilder(name ?? "");
}

// node_modules/drizzle-orm/pg-core/columns/text.js
class PgTextBuilder extends PgColumnBuilder {
  static [entityKind] = "PgTextBuilder";
  constructor(name, config) {
    super(name, "string", "PgText");
    this.config.enumValues = config.enum;
  }
  build(table) {
    return new PgText(table, this.config);
  }
}

class PgText extends PgColumn {
  static [entityKind] = "PgText";
  enumValues = this.config.enumValues;
  getSQLType() {
    return "text";
  }
}
function text(a, b = {}) {
  const { name, config } = getColumnNameAndConfig(a, b);
  return new PgTextBuilder(name, config);
}

// node_modules/drizzle-orm/pg-core/columns/time.js
class PgTimeBuilder extends PgDateColumnBaseBuilder {
  constructor(name, withTimezone, precision) {
    super(name, "string", "PgTime");
    this.withTimezone = withTimezone;
    this.precision = precision;
    this.config.withTimezone = withTimezone;
    this.config.precision = precision;
  }
  static [entityKind] = "PgTimeBuilder";
  build(table) {
    return new PgTime(table, this.config);
  }
}

class PgTime extends PgColumn {
  static [entityKind] = "PgTime";
  withTimezone;
  precision;
  constructor(table, config) {
    super(table, config);
    this.withTimezone = config.withTimezone;
    this.precision = config.precision;
  }
  getSQLType() {
    const precision = this.precision === undefined ? "" : `(${this.precision})`;
    return `time${precision}${this.withTimezone ? " with time zone" : ""}`;
  }
}
function time(a, b = {}) {
  const { name, config } = getColumnNameAndConfig(a, b);
  return new PgTimeBuilder(name, config.withTimezone ?? false, config.precision);
}

// node_modules/drizzle-orm/pg-core/columns/timestamp.js
class PgTimestampBuilder extends PgDateColumnBaseBuilder {
  static [entityKind] = "PgTimestampBuilder";
  constructor(name, withTimezone, precision) {
    super(name, "date", "PgTimestamp");
    this.config.withTimezone = withTimezone;
    this.config.precision = precision;
  }
  build(table) {
    return new PgTimestamp(table, this.config);
  }
}

class PgTimestamp extends PgColumn {
  static [entityKind] = "PgTimestamp";
  withTimezone;
  precision;
  constructor(table, config) {
    super(table, config);
    this.withTimezone = config.withTimezone;
    this.precision = config.precision;
  }
  getSQLType() {
    const precision = this.precision === undefined ? "" : ` (${this.precision})`;
    return `timestamp${precision}${this.withTimezone ? " with time zone" : ""}`;
  }
  mapFromDriverValue(value) {
    if (typeof value === "string")
      return new Date(this.withTimezone ? value : value + "+0000");
    return value;
  }
  mapToDriverValue = (value) => {
    return value.toISOString();
  };
}

class PgTimestampStringBuilder extends PgDateColumnBaseBuilder {
  static [entityKind] = "PgTimestampStringBuilder";
  constructor(name, withTimezone, precision) {
    super(name, "string", "PgTimestampString");
    this.config.withTimezone = withTimezone;
    this.config.precision = precision;
  }
  build(table) {
    return new PgTimestampString(table, this.config);
  }
}

class PgTimestampString extends PgColumn {
  static [entityKind] = "PgTimestampString";
  withTimezone;
  precision;
  constructor(table, config) {
    super(table, config);
    this.withTimezone = config.withTimezone;
    this.precision = config.precision;
  }
  getSQLType() {
    const precision = this.precision === undefined ? "" : `(${this.precision})`;
    return `timestamp${precision}${this.withTimezone ? " with time zone" : ""}`;
  }
  mapFromDriverValue(value) {
    if (typeof value === "string")
      return value;
    const shortened = value.toISOString().slice(0, -1).replace("T", " ");
    if (this.withTimezone) {
      const offset = value.getTimezoneOffset();
      const sign = offset <= 0 ? "+" : "-";
      return `${shortened}${sign}${Math.floor(Math.abs(offset) / 60).toString().padStart(2, "0")}`;
    }
    return shortened;
  }
}
function timestamp(a, b = {}) {
  const { name, config } = getColumnNameAndConfig(a, b);
  if (config?.mode === "string") {
    return new PgTimestampStringBuilder(name, config.withTimezone ?? false, config.precision);
  }
  return new PgTimestampBuilder(name, config?.withTimezone ?? false, config?.precision);
}

// node_modules/drizzle-orm/pg-core/columns/uuid.js
class PgUUIDBuilder extends PgColumnBuilder {
  static [entityKind] = "PgUUIDBuilder";
  constructor(name) {
    super(name, "string", "PgUUID");
  }
  defaultRandom() {
    return this.default(sql`gen_random_uuid()`);
  }
  build(table) {
    return new PgUUID(table, this.config);
  }
}

class PgUUID extends PgColumn {
  static [entityKind] = "PgUUID";
  getSQLType() {
    return "uuid";
  }
}
function uuid(name) {
  return new PgUUIDBuilder(name ?? "");
}

// node_modules/drizzle-orm/pg-core/columns/varchar.js
class PgVarcharBuilder extends PgColumnBuilder {
  static [entityKind] = "PgVarcharBuilder";
  constructor(name, config) {
    super(name, "string", "PgVarchar");
    this.config.length = config.length;
    this.config.enumValues = config.enum;
  }
  build(table) {
    return new PgVarchar(table, this.config);
  }
}

class PgVarchar extends PgColumn {
  static [entityKind] = "PgVarchar";
  length = this.config.length;
  enumValues = this.config.enumValues;
  getSQLType() {
    return this.length === undefined ? `varchar` : `varchar(${this.length})`;
  }
}
function varchar(a, b = {}) {
  const { name, config } = getColumnNameAndConfig(a, b);
  return new PgVarcharBuilder(name, config);
}

// node_modules/drizzle-orm/pg-core/columns/vector_extension/bit.js
class PgBinaryVectorBuilder extends PgColumnBuilder {
  static [entityKind] = "PgBinaryVectorBuilder";
  constructor(name, config) {
    super(name, "string", "PgBinaryVector");
    this.config.dimensions = config.dimensions;
  }
  build(table) {
    return new PgBinaryVector(table, this.config);
  }
}

class PgBinaryVector extends PgColumn {
  static [entityKind] = "PgBinaryVector";
  dimensions = this.config.dimensions;
  getSQLType() {
    return `bit(${this.dimensions})`;
  }
}
function bit(a, b) {
  const { name, config } = getColumnNameAndConfig(a, b);
  return new PgBinaryVectorBuilder(name, config);
}

// node_modules/drizzle-orm/pg-core/columns/vector_extension/halfvec.js
class PgHalfVectorBuilder extends PgColumnBuilder {
  static [entityKind] = "PgHalfVectorBuilder";
  constructor(name, config) {
    super(name, "array", "PgHalfVector");
    this.config.dimensions = config.dimensions;
  }
  build(table) {
    return new PgHalfVector(table, this.config);
  }
}

class PgHalfVector extends PgColumn {
  static [entityKind] = "PgHalfVector";
  dimensions = this.config.dimensions;
  getSQLType() {
    return `halfvec(${this.dimensions})`;
  }
  mapToDriverValue(value) {
    return JSON.stringify(value);
  }
  mapFromDriverValue(value) {
    return value.slice(1, -1).split(",").map((v) => Number.parseFloat(v));
  }
}
function halfvec(a, b) {
  const { name, config } = getColumnNameAndConfig(a, b);
  return new PgHalfVectorBuilder(name, config);
}

// node_modules/drizzle-orm/pg-core/columns/vector_extension/sparsevec.js
class PgSparseVectorBuilder extends PgColumnBuilder {
  static [entityKind] = "PgSparseVectorBuilder";
  constructor(name, config) {
    super(name, "string", "PgSparseVector");
    this.config.dimensions = config.dimensions;
  }
  build(table) {
    return new PgSparseVector(table, this.config);
  }
}

class PgSparseVector extends PgColumn {
  static [entityKind] = "PgSparseVector";
  dimensions = this.config.dimensions;
  getSQLType() {
    return `sparsevec(${this.dimensions})`;
  }
}
function sparsevec(a, b) {
  const { name, config } = getColumnNameAndConfig(a, b);
  return new PgSparseVectorBuilder(name, config);
}

// node_modules/drizzle-orm/pg-core/columns/vector_extension/vector.js
class PgVectorBuilder extends PgColumnBuilder {
  static [entityKind] = "PgVectorBuilder";
  constructor(name, config) {
    super(name, "array", "PgVector");
    this.config.dimensions = config.dimensions;
  }
  build(table) {
    return new PgVector(table, this.config);
  }
}

class PgVector extends PgColumn {
  static [entityKind] = "PgVector";
  dimensions = this.config.dimensions;
  getSQLType() {
    return `vector(${this.dimensions})`;
  }
  mapToDriverValue(value) {
    return JSON.stringify(value);
  }
  mapFromDriverValue(value) {
    return value.slice(1, -1).split(",").map((v) => Number.parseFloat(v));
  }
}
function vector(a, b) {
  const { name, config } = getColumnNameAndConfig(a, b);
  return new PgVectorBuilder(name, config);
}

// node_modules/drizzle-orm/pg-core/columns/all.js
function getPgColumnBuilders() {
  return {
    bigint,
    bigserial,
    boolean,
    char,
    cidr,
    customType,
    date,
    doublePrecision,
    inet,
    integer,
    interval,
    json,
    jsonb,
    line,
    macaddr,
    macaddr8,
    numeric,
    point,
    geometry,
    real,
    serial,
    smallint,
    smallserial,
    text,
    time,
    timestamp,
    uuid,
    varchar,
    bit,
    halfvec,
    sparsevec,
    vector
  };
}

// node_modules/drizzle-orm/pg-core/table.js
var InlineForeignKeys = Symbol.for("drizzle:PgInlineForeignKeys");
var EnableRLS = Symbol.for("drizzle:EnableRLS");

class PgTable extends Table {
  static [entityKind] = "PgTable";
  static Symbol = Object.assign({}, Table.Symbol, {
    InlineForeignKeys,
    EnableRLS
  });
  [InlineForeignKeys] = [];
  [EnableRLS] = false;
  [Table.Symbol.ExtraConfigBuilder] = undefined;
  [Table.Symbol.ExtraConfigColumns] = {};
}
function pgTableWithSchema(name, columns, extraConfig, schema, baseName = name) {
  const rawTable = new PgTable(name, schema, baseName);
  const parsedColumns = typeof columns === "function" ? columns(getPgColumnBuilders()) : columns;
  const builtColumns = Object.fromEntries(Object.entries(parsedColumns).map(([name2, colBuilderBase]) => {
    const colBuilder = colBuilderBase;
    colBuilder.setName(name2);
    const column = colBuilder.build(rawTable);
    rawTable[InlineForeignKeys].push(...colBuilder.buildForeignKeys(column, rawTable));
    return [name2, column];
  }));
  const builtColumnsForExtraConfig = Object.fromEntries(Object.entries(parsedColumns).map(([name2, colBuilderBase]) => {
    const colBuilder = colBuilderBase;
    colBuilder.setName(name2);
    const column = colBuilder.buildExtraConfigColumn(rawTable);
    return [name2, column];
  }));
  const table = Object.assign(rawTable, builtColumns);
  table[Table.Symbol.Columns] = builtColumns;
  table[Table.Symbol.ExtraConfigColumns] = builtColumnsForExtraConfig;
  if (extraConfig) {
    table[PgTable.Symbol.ExtraConfigBuilder] = extraConfig;
  }
  return Object.assign(table, {
    enableRLS: () => {
      table[PgTable.Symbol.EnableRLS] = true;
      return table;
    }
  });
}
var pgTable = (name, columns, extraConfig) => {
  return pgTableWithSchema(name, columns, extraConfig, undefined);
};

// node_modules/drizzle-orm/pg-core/primary-keys.js
class PrimaryKeyBuilder {
  static [entityKind] = "PgPrimaryKeyBuilder";
  columns;
  name;
  constructor(columns, name) {
    this.columns = columns;
    this.name = name;
  }
  build(table) {
    return new PrimaryKey(table, this.columns, this.name);
  }
}

class PrimaryKey {
  constructor(table, columns, name) {
    this.table = table;
    this.columns = columns;
    this.name = name;
  }
  static [entityKind] = "PgPrimaryKey";
  columns;
  name;
  getName() {
    return this.name ?? `${this.table[PgTable.Symbol.Name]}_${this.columns.map((column) => column.name).join("_")}_pk`;
  }
}

// node_modules/drizzle-orm/pg-core/view-common.js
var PgViewConfig = Symbol.for("drizzle:PgViewConfig");

// node_modules/drizzle-orm/casing.js
function toSnakeCase(input) {
  const words = input.replace(/['\u2019]/g, "").match(/[\da-z]+|[A-Z]+(?![a-z])|[A-Z][\da-z]+/g) ?? [];
  return words.map((word) => word.toLowerCase()).join("_");
}
function toCamelCase(input) {
  const words = input.replace(/['\u2019]/g, "").match(/[\da-z]+|[A-Z]+(?![a-z])|[A-Z][\da-z]+/g) ?? [];
  return words.reduce((acc, word, i) => {
    const formattedWord = i === 0 ? word.toLowerCase() : `${word[0].toUpperCase()}${word.slice(1)}`;
    return acc + formattedWord;
  }, "");
}
function noopCase(input) {
  return input;
}

class CasingCache {
  static [entityKind] = "CasingCache";
  cache = {};
  cachedTables = {};
  convert;
  constructor(casing) {
    this.convert = casing === "snake_case" ? toSnakeCase : casing === "camelCase" ? toCamelCase : noopCase;
  }
  getColumnCasing(column) {
    if (!column.keyAsName)
      return column.name;
    const schema = column.table[Table.Symbol.Schema] ?? "public";
    const tableName = column.table[Table.Symbol.OriginalName];
    const key = `${schema}.${tableName}.${column.name}`;
    if (!this.cache[key]) {
      this.cacheTable(column.table);
    }
    return this.cache[key];
  }
  cacheTable(table) {
    const schema = table[Table.Symbol.Schema] ?? "public";
    const tableName = table[Table.Symbol.OriginalName];
    const tableKey = `${schema}.${tableName}`;
    if (!this.cachedTables[tableKey]) {
      for (const column of Object.values(table[Table.Symbol.Columns])) {
        const columnKey = `${tableKey}.${column.name}`;
        this.cache[columnKey] = this.convert(column.name);
      }
      this.cachedTables[tableKey] = true;
    }
  }
  clearCache() {
    this.cache = {};
    this.cachedTables = {};
  }
}

// node_modules/drizzle-orm/errors.js
class DrizzleError extends Error {
  static [entityKind] = "DrizzleError";
  constructor({ message, cause }) {
    super(message);
    this.name = "DrizzleError";
    this.cause = cause;
  }
}

class DrizzleQueryError extends Error {
  constructor(query, params, cause) {
    super(`Failed query: ${query}
params: ${params}`);
    this.query = query;
    this.params = params;
    this.cause = cause;
    Error.captureStackTrace(this, DrizzleQueryError);
    if (cause)
      this.cause = cause;
  }
}

class TransactionRollbackError extends DrizzleError {
  static [entityKind] = "TransactionRollbackError";
  constructor() {
    super({ message: "Rollback" });
  }
}

// node_modules/drizzle-orm/sql/expressions/conditions.js
function bindIfParam(value, column) {
  if (isDriverValueEncoder(column) && !isSQLWrapper(value) && !is(value, Param) && !is(value, Placeholder) && !is(value, Column) && !is(value, Table) && !is(value, View)) {
    return new Param(value, column);
  }
  return value;
}
var eq = (left, right) => {
  return sql`${left} = ${bindIfParam(right, left)}`;
};
var ne = (left, right) => {
  return sql`${left} <> ${bindIfParam(right, left)}`;
};
function and(...unfilteredConditions) {
  const conditions = unfilteredConditions.filter((c) => c !== undefined);
  if (conditions.length === 0) {
    return;
  }
  if (conditions.length === 1) {
    return new SQL(conditions);
  }
  return new SQL([
    new StringChunk("("),
    sql.join(conditions, new StringChunk(" and ")),
    new StringChunk(")")
  ]);
}
function or(...unfilteredConditions) {
  const conditions = unfilteredConditions.filter((c) => c !== undefined);
  if (conditions.length === 0) {
    return;
  }
  if (conditions.length === 1) {
    return new SQL(conditions);
  }
  return new SQL([
    new StringChunk("("),
    sql.join(conditions, new StringChunk(" or ")),
    new StringChunk(")")
  ]);
}
function not(condition) {
  return sql`not ${condition}`;
}
var gt = (left, right) => {
  return sql`${left} > ${bindIfParam(right, left)}`;
};
var gte = (left, right) => {
  return sql`${left} >= ${bindIfParam(right, left)}`;
};
var lt = (left, right) => {
  return sql`${left} < ${bindIfParam(right, left)}`;
};
var lte = (left, right) => {
  return sql`${left} <= ${bindIfParam(right, left)}`;
};
function inArray(column, values) {
  if (Array.isArray(values)) {
    if (values.length === 0) {
      return sql`false`;
    }
    return sql`${column} in ${values.map((v) => bindIfParam(v, column))}`;
  }
  return sql`${column} in ${bindIfParam(values, column)}`;
}
function notInArray(column, values) {
  if (Array.isArray(values)) {
    if (values.length === 0) {
      return sql`true`;
    }
    return sql`${column} not in ${values.map((v) => bindIfParam(v, column))}`;
  }
  return sql`${column} not in ${bindIfParam(values, column)}`;
}
function isNull(value) {
  return sql`${value} is null`;
}
function isNotNull(value) {
  return sql`${value} is not null`;
}
function exists(subquery) {
  return sql`exists ${subquery}`;
}
function notExists(subquery) {
  return sql`not exists ${subquery}`;
}
function between(column, min, max) {
  return sql`${column} between ${bindIfParam(min, column)} and ${bindIfParam(max, column)}`;
}
function notBetween(column, min, max) {
  return sql`${column} not between ${bindIfParam(min, column)} and ${bindIfParam(max, column)}`;
}
function like(column, value) {
  return sql`${column} like ${value}`;
}
function notLike(column, value) {
  return sql`${column} not like ${value}`;
}
function ilike(column, value) {
  return sql`${column} ilike ${value}`;
}
function notIlike(column, value) {
  return sql`${column} not ilike ${value}`;
}

// node_modules/drizzle-orm/sql/expressions/select.js
function asc(column) {
  return sql`${column} asc`;
}
function desc(column) {
  return sql`${column} desc`;
}

// node_modules/drizzle-orm/relations.js
class Relation {
  constructor(sourceTable, referencedTable, relationName) {
    this.sourceTable = sourceTable;
    this.referencedTable = referencedTable;
    this.relationName = relationName;
    this.referencedTableName = referencedTable[Table.Symbol.Name];
  }
  static [entityKind] = "Relation";
  referencedTableName;
  fieldName;
}

class Relations {
  constructor(table, config) {
    this.table = table;
    this.config = config;
  }
  static [entityKind] = "Relations";
}

class One extends Relation {
  constructor(sourceTable, referencedTable, config, isNullable) {
    super(sourceTable, referencedTable, config?.relationName);
    this.config = config;
    this.isNullable = isNullable;
  }
  static [entityKind] = "One";
  withFieldName(fieldName) {
    const relation = new One(this.sourceTable, this.referencedTable, this.config, this.isNullable);
    relation.fieldName = fieldName;
    return relation;
  }
}

class Many extends Relation {
  constructor(sourceTable, referencedTable, config) {
    super(sourceTable, referencedTable, config?.relationName);
    this.config = config;
  }
  static [entityKind] = "Many";
  withFieldName(fieldName) {
    const relation = new Many(this.sourceTable, this.referencedTable, this.config);
    relation.fieldName = fieldName;
    return relation;
  }
}
function getOperators() {
  return {
    and,
    between,
    eq,
    exists,
    gt,
    gte,
    ilike,
    inArray,
    isNull,
    isNotNull,
    like,
    lt,
    lte,
    ne,
    not,
    notBetween,
    notExists,
    notLike,
    notIlike,
    notInArray,
    or,
    sql
  };
}
function getOrderByOperators() {
  return {
    sql,
    asc,
    desc
  };
}
function extractTablesRelationalConfig(schema, configHelpers) {
  if (Object.keys(schema).length === 1 && "default" in schema && !is(schema["default"], Table)) {
    schema = schema["default"];
  }
  const tableNamesMap = {};
  const relationsBuffer = {};
  const tablesConfig = {};
  for (const [key, value] of Object.entries(schema)) {
    if (is(value, Table)) {
      const dbName = getTableUniqueName(value);
      const bufferedRelations = relationsBuffer[dbName];
      tableNamesMap[dbName] = key;
      tablesConfig[key] = {
        tsName: key,
        dbName: value[Table.Symbol.Name],
        schema: value[Table.Symbol.Schema],
        columns: value[Table.Symbol.Columns],
        relations: bufferedRelations?.relations ?? {},
        primaryKey: bufferedRelations?.primaryKey ?? []
      };
      for (const column of Object.values(value[Table.Symbol.Columns])) {
        if (column.primary) {
          tablesConfig[key].primaryKey.push(column);
        }
      }
      const extraConfig = value[Table.Symbol.ExtraConfigBuilder]?.(value[Table.Symbol.ExtraConfigColumns]);
      if (extraConfig) {
        for (const configEntry of Object.values(extraConfig)) {
          if (is(configEntry, PrimaryKeyBuilder)) {
            tablesConfig[key].primaryKey.push(...configEntry.columns);
          }
        }
      }
    } else if (is(value, Relations)) {
      const dbName = getTableUniqueName(value.table);
      const tableName = tableNamesMap[dbName];
      const relations2 = value.config(configHelpers(value.table));
      let primaryKey;
      for (const [relationName, relation] of Object.entries(relations2)) {
        if (tableName) {
          const tableConfig = tablesConfig[tableName];
          tableConfig.relations[relationName] = relation;
          if (primaryKey) {
            tableConfig.primaryKey.push(...primaryKey);
          }
        } else {
          if (!(dbName in relationsBuffer)) {
            relationsBuffer[dbName] = {
              relations: {},
              primaryKey
            };
          }
          relationsBuffer[dbName].relations[relationName] = relation;
        }
      }
    }
  }
  return { tables: tablesConfig, tableNamesMap };
}
function createOne(sourceTable) {
  return function one(table, config) {
    return new One(sourceTable, table, config, config?.fields.reduce((res, f) => res && f.notNull, true) ?? false);
  };
}
function createMany(sourceTable) {
  return function many(referencedTable, config) {
    return new Many(sourceTable, referencedTable, config);
  };
}
function normalizeRelation(schema, tableNamesMap, relation) {
  if (is(relation, One) && relation.config) {
    return {
      fields: relation.config.fields,
      references: relation.config.references
    };
  }
  const referencedTableTsName = tableNamesMap[getTableUniqueName(relation.referencedTable)];
  if (!referencedTableTsName) {
    throw new Error(`Table "${relation.referencedTable[Table.Symbol.Name]}" not found in schema`);
  }
  const referencedTableConfig = schema[referencedTableTsName];
  if (!referencedTableConfig) {
    throw new Error(`Table "${referencedTableTsName}" not found in schema`);
  }
  const sourceTable = relation.sourceTable;
  const sourceTableTsName = tableNamesMap[getTableUniqueName(sourceTable)];
  if (!sourceTableTsName) {
    throw new Error(`Table "${sourceTable[Table.Symbol.Name]}" not found in schema`);
  }
  const reverseRelations = [];
  for (const referencedTableRelation of Object.values(referencedTableConfig.relations)) {
    if (relation.relationName && relation !== referencedTableRelation && referencedTableRelation.relationName === relation.relationName || !relation.relationName && referencedTableRelation.referencedTable === relation.sourceTable) {
      reverseRelations.push(referencedTableRelation);
    }
  }
  if (reverseRelations.length > 1) {
    throw relation.relationName ? new Error(`There are multiple relations with name "${relation.relationName}" in table "${referencedTableTsName}"`) : new Error(`There are multiple relations between "${referencedTableTsName}" and "${relation.sourceTable[Table.Symbol.Name]}". Please specify relation name`);
  }
  if (reverseRelations[0] && is(reverseRelations[0], One) && reverseRelations[0].config) {
    return {
      fields: reverseRelations[0].config.references,
      references: reverseRelations[0].config.fields
    };
  }
  throw new Error(`There is not enough information to infer relation "${sourceTableTsName}.${relation.fieldName}"`);
}
function createTableRelationsHelpers(sourceTable) {
  return {
    one: createOne(sourceTable),
    many: createMany(sourceTable)
  };
}
function mapRelationalRow(tablesConfig, tableConfig, row, buildQueryResultSelection, mapColumnValue = (value) => value) {
  const result = {};
  for (const [
    selectionItemIndex,
    selectionItem
  ] of buildQueryResultSelection.entries()) {
    if (selectionItem.isJson) {
      const relation = tableConfig.relations[selectionItem.tsKey];
      const rawSubRows = row[selectionItemIndex];
      const subRows = typeof rawSubRows === "string" ? JSON.parse(rawSubRows) : rawSubRows;
      result[selectionItem.tsKey] = is(relation, One) ? subRows && mapRelationalRow(tablesConfig, tablesConfig[selectionItem.relationTableTsKey], subRows, selectionItem.selection, mapColumnValue) : subRows.map((subRow) => mapRelationalRow(tablesConfig, tablesConfig[selectionItem.relationTableTsKey], subRow, selectionItem.selection, mapColumnValue));
    } else {
      const value = mapColumnValue(row[selectionItemIndex]);
      const field = selectionItem.field;
      let decoder;
      if (is(field, Column)) {
        decoder = field;
      } else if (is(field, SQL)) {
        decoder = field.decoder;
      } else {
        decoder = field.sql.decoder;
      }
      result[selectionItem.tsKey] = value === null ? null : decoder.mapFromDriverValue(value);
    }
  }
  return result;
}

// node_modules/drizzle-orm/sql/functions/aggregate.js
function count(expression) {
  return sql`count(${expression || sql.raw("*")})`.mapWith(Number);
}

// node_modules/drizzle-orm/pg-core/view-base.js
class PgViewBase extends View {
  static [entityKind] = "PgViewBase";
}

// node_modules/drizzle-orm/pg-core/dialect.js
class PgDialect {
  static [entityKind] = "PgDialect";
  casing;
  constructor(config) {
    this.casing = new CasingCache(config?.casing);
  }
  async migrate(migrations, session, config) {
    const migrationsTable = typeof config === "string" ? "__drizzle_migrations" : config.migrationsTable ?? "__drizzle_migrations";
    const migrationsSchema = typeof config === "string" ? "drizzle" : config.migrationsSchema ?? "drizzle";
    const migrationTableCreate = sql`
			CREATE TABLE IF NOT EXISTS ${sql.identifier(migrationsSchema)}.${sql.identifier(migrationsTable)} (
				id SERIAL PRIMARY KEY,
				hash text NOT NULL,
				created_at bigint
			)
		`;
    await session.execute(sql`CREATE SCHEMA IF NOT EXISTS ${sql.identifier(migrationsSchema)}`);
    await session.execute(migrationTableCreate);
    const dbMigrations = await session.all(sql`select id, hash, created_at from ${sql.identifier(migrationsSchema)}.${sql.identifier(migrationsTable)} order by created_at desc limit 1`);
    const lastDbMigration = dbMigrations[0];
    await session.transaction(async (tx) => {
      for await (const migration of migrations) {
        if (!lastDbMigration || Number(lastDbMigration.created_at) < migration.folderMillis) {
          for (const stmt of migration.sql) {
            await tx.execute(sql.raw(stmt));
          }
          await tx.execute(sql`insert into ${sql.identifier(migrationsSchema)}.${sql.identifier(migrationsTable)} ("hash", "created_at") values(${migration.hash}, ${migration.folderMillis})`);
        }
      }
    });
  }
  escapeName(name) {
    return `"${name.replace(/"/g, '""')}"`;
  }
  escapeParam(num) {
    return `$${num + 1}`;
  }
  escapeString(str) {
    return `'${str.replace(/'/g, "''")}'`;
  }
  buildWithCTE(queries) {
    if (!queries?.length)
      return;
    const withSqlChunks = [sql`with `];
    for (const [i, w] of queries.entries()) {
      withSqlChunks.push(sql`${sql.identifier(w._.alias)} as (${w._.sql})`);
      if (i < queries.length - 1) {
        withSqlChunks.push(sql`, `);
      }
    }
    withSqlChunks.push(sql` `);
    return sql.join(withSqlChunks);
  }
  buildDeleteQuery({ table, where, returning, withList }) {
    const withSql = this.buildWithCTE(withList);
    const returningSql = returning ? sql` returning ${this.buildSelection(returning, { isSingleTable: true })}` : undefined;
    const whereSql = where ? sql` where ${where}` : undefined;
    return sql`${withSql}delete from ${table}${whereSql}${returningSql}`;
  }
  buildUpdateSet(table, set) {
    const tableColumns = table[Table.Symbol.Columns];
    const columnNames = Object.keys(tableColumns).filter((colName) => set[colName] !== undefined || tableColumns[colName]?.onUpdateFn !== undefined);
    const setSize = columnNames.length;
    return sql.join(columnNames.flatMap((colName, i) => {
      const col = tableColumns[colName];
      const onUpdateFnResult = col.onUpdateFn?.();
      const value = set[colName] ?? (is(onUpdateFnResult, SQL) ? onUpdateFnResult : sql.param(onUpdateFnResult, col));
      const res = sql`${sql.identifier(this.casing.getColumnCasing(col))} = ${value}`;
      if (i < setSize - 1) {
        return [res, sql.raw(", ")];
      }
      return [res];
    }));
  }
  buildUpdateQuery({ table, set, where, returning, withList, from, joins }) {
    const withSql = this.buildWithCTE(withList);
    const tableName = table[PgTable.Symbol.Name];
    const tableSchema = table[PgTable.Symbol.Schema];
    const origTableName = table[PgTable.Symbol.OriginalName];
    const alias = tableName === origTableName ? undefined : tableName;
    const tableSql = sql`${tableSchema ? sql`${sql.identifier(tableSchema)}.` : undefined}${sql.identifier(origTableName)}${alias && sql` ${sql.identifier(alias)}`}`;
    const setSql = this.buildUpdateSet(table, set);
    const fromSql = from && sql.join([sql.raw(" from "), this.buildFromTable(from)]);
    const joinsSql = this.buildJoins(joins);
    const returningSql = returning ? sql` returning ${this.buildSelection(returning, { isSingleTable: !from })}` : undefined;
    const whereSql = where ? sql` where ${where}` : undefined;
    return sql`${withSql}update ${tableSql} set ${setSql}${fromSql}${joinsSql}${whereSql}${returningSql}`;
  }
  buildSelection(fields, { isSingleTable = false } = {}) {
    const columnsLen = fields.length;
    const chunks = fields.flatMap(({ field }, i) => {
      const chunk = [];
      if (is(field, SQL.Aliased) && field.isSelectionField) {
        chunk.push(sql.identifier(field.fieldAlias));
      } else if (is(field, SQL.Aliased) || is(field, SQL)) {
        const query = is(field, SQL.Aliased) ? field.sql : field;
        if (isSingleTable) {
          chunk.push(new SQL(query.queryChunks.map((c) => {
            if (is(c, PgColumn)) {
              return sql.identifier(this.casing.getColumnCasing(c));
            }
            return c;
          })));
        } else {
          chunk.push(query);
        }
        if (is(field, SQL.Aliased)) {
          chunk.push(sql` as ${sql.identifier(field.fieldAlias)}`);
        }
      } else if (is(field, Column)) {
        if (isSingleTable) {
          chunk.push(sql.identifier(this.casing.getColumnCasing(field)));
        } else {
          chunk.push(field);
        }
      } else if (is(field, Subquery)) {
        const entries = Object.entries(field._.selectedFields);
        if (entries.length === 1) {
          const entry = entries[0][1];
          const fieldDecoder = is(entry, SQL) ? entry.decoder : is(entry, Column) ? { mapFromDriverValue: (v) => entry.mapFromDriverValue(v) } : entry.sql.decoder;
          if (fieldDecoder) {
            field._.sql.decoder = fieldDecoder;
          }
        }
        chunk.push(field);
      }
      if (i < columnsLen - 1) {
        chunk.push(sql`, `);
      }
      return chunk;
    });
    return sql.join(chunks);
  }
  buildJoins(joins) {
    if (!joins || joins.length === 0) {
      return;
    }
    const joinsArray = [];
    for (const [index, joinMeta] of joins.entries()) {
      if (index === 0) {
        joinsArray.push(sql` `);
      }
      const table = joinMeta.table;
      const lateralSql = joinMeta.lateral ? sql` lateral` : undefined;
      const onSql = joinMeta.on ? sql` on ${joinMeta.on}` : undefined;
      if (is(table, PgTable)) {
        const tableName = table[PgTable.Symbol.Name];
        const tableSchema = table[PgTable.Symbol.Schema];
        const origTableName = table[PgTable.Symbol.OriginalName];
        const alias = tableName === origTableName ? undefined : joinMeta.alias;
        joinsArray.push(sql`${sql.raw(joinMeta.joinType)} join${lateralSql} ${tableSchema ? sql`${sql.identifier(tableSchema)}.` : undefined}${sql.identifier(origTableName)}${alias && sql` ${sql.identifier(alias)}`}${onSql}`);
      } else if (is(table, View)) {
        const viewName = table[ViewBaseConfig].name;
        const viewSchema = table[ViewBaseConfig].schema;
        const origViewName = table[ViewBaseConfig].originalName;
        const alias = viewName === origViewName ? undefined : joinMeta.alias;
        joinsArray.push(sql`${sql.raw(joinMeta.joinType)} join${lateralSql} ${viewSchema ? sql`${sql.identifier(viewSchema)}.` : undefined}${sql.identifier(origViewName)}${alias && sql` ${sql.identifier(alias)}`}${onSql}`);
      } else {
        joinsArray.push(sql`${sql.raw(joinMeta.joinType)} join${lateralSql} ${table}${onSql}`);
      }
      if (index < joins.length - 1) {
        joinsArray.push(sql` `);
      }
    }
    return sql.join(joinsArray);
  }
  buildFromTable(table) {
    if (is(table, Table) && table[Table.Symbol.IsAlias]) {
      let fullName = sql`${sql.identifier(table[Table.Symbol.OriginalName])}`;
      if (table[Table.Symbol.Schema]) {
        fullName = sql`${sql.identifier(table[Table.Symbol.Schema])}.${fullName}`;
      }
      return sql`${fullName} ${sql.identifier(table[Table.Symbol.Name])}`;
    }
    return table;
  }
  buildSelectQuery({
    withList,
    fields,
    fieldsFlat,
    where,
    having,
    table,
    joins,
    orderBy,
    groupBy,
    limit,
    offset,
    lockingClause,
    distinct,
    setOperators
  }) {
    const fieldsList = fieldsFlat ?? orderSelectedFields(fields);
    for (const f of fieldsList) {
      if (is(f.field, Column) && getTableName(f.field.table) !== (is(table, Subquery) ? table._.alias : is(table, PgViewBase) ? table[ViewBaseConfig].name : is(table, SQL) ? undefined : getTableName(table)) && !((table2) => joins?.some(({ alias }) => alias === (table2[Table.Symbol.IsAlias] ? getTableName(table2) : table2[Table.Symbol.BaseName])))(f.field.table)) {
        const tableName = getTableName(f.field.table);
        throw new Error(`Your "${f.path.join("->")}" field references a column "${tableName}"."${f.field.name}", but the table "${tableName}" is not part of the query! Did you forget to join it?`);
      }
    }
    const isSingleTable = !joins || joins.length === 0;
    const withSql = this.buildWithCTE(withList);
    let distinctSql;
    if (distinct) {
      distinctSql = distinct === true ? sql` distinct` : sql` distinct on (${sql.join(distinct.on, sql`, `)})`;
    }
    const selection = this.buildSelection(fieldsList, { isSingleTable });
    const tableSql = this.buildFromTable(table);
    const joinsSql = this.buildJoins(joins);
    const whereSql = where ? sql` where ${where}` : undefined;
    const havingSql = having ? sql` having ${having}` : undefined;
    let orderBySql;
    if (orderBy && orderBy.length > 0) {
      orderBySql = sql` order by ${sql.join(orderBy, sql`, `)}`;
    }
    let groupBySql;
    if (groupBy && groupBy.length > 0) {
      groupBySql = sql` group by ${sql.join(groupBy, sql`, `)}`;
    }
    const limitSql = typeof limit === "object" || typeof limit === "number" && limit >= 0 ? sql` limit ${limit}` : undefined;
    const offsetSql = offset ? sql` offset ${offset}` : undefined;
    const lockingClauseSql = sql.empty();
    if (lockingClause) {
      const clauseSql = sql` for ${sql.raw(lockingClause.strength)}`;
      if (lockingClause.config.of) {
        clauseSql.append(sql` of ${sql.join(Array.isArray(lockingClause.config.of) ? lockingClause.config.of : [lockingClause.config.of], sql`, `)}`);
      }
      if (lockingClause.config.noWait) {
        clauseSql.append(sql` nowait`);
      } else if (lockingClause.config.skipLocked) {
        clauseSql.append(sql` skip locked`);
      }
      lockingClauseSql.append(clauseSql);
    }
    const finalQuery = sql`${withSql}select${distinctSql} ${selection} from ${tableSql}${joinsSql}${whereSql}${groupBySql}${havingSql}${orderBySql}${limitSql}${offsetSql}${lockingClauseSql}`;
    if (setOperators.length > 0) {
      return this.buildSetOperations(finalQuery, setOperators);
    }
    return finalQuery;
  }
  buildSetOperations(leftSelect, setOperators) {
    const [setOperator, ...rest] = setOperators;
    if (!setOperator) {
      throw new Error("Cannot pass undefined values to any set operator");
    }
    if (rest.length === 0) {
      return this.buildSetOperationQuery({ leftSelect, setOperator });
    }
    return this.buildSetOperations(this.buildSetOperationQuery({ leftSelect, setOperator }), rest);
  }
  buildSetOperationQuery({
    leftSelect,
    setOperator: { type, isAll, rightSelect, limit, orderBy, offset }
  }) {
    const leftChunk = sql`(${leftSelect.getSQL()}) `;
    const rightChunk = sql`(${rightSelect.getSQL()})`;
    let orderBySql;
    if (orderBy && orderBy.length > 0) {
      const orderByValues = [];
      for (const singleOrderBy of orderBy) {
        if (is(singleOrderBy, PgColumn)) {
          orderByValues.push(sql.identifier(singleOrderBy.name));
        } else if (is(singleOrderBy, SQL)) {
          for (let i = 0;i < singleOrderBy.queryChunks.length; i++) {
            const chunk = singleOrderBy.queryChunks[i];
            if (is(chunk, PgColumn)) {
              singleOrderBy.queryChunks[i] = sql.identifier(chunk.name);
            }
          }
          orderByValues.push(sql`${singleOrderBy}`);
        } else {
          orderByValues.push(sql`${singleOrderBy}`);
        }
      }
      orderBySql = sql` order by ${sql.join(orderByValues, sql`, `)} `;
    }
    const limitSql = typeof limit === "object" || typeof limit === "number" && limit >= 0 ? sql` limit ${limit}` : undefined;
    const operatorChunk = sql.raw(`${type} ${isAll ? "all " : ""}`);
    const offsetSql = offset ? sql` offset ${offset}` : undefined;
    return sql`${leftChunk}${operatorChunk}${rightChunk}${orderBySql}${limitSql}${offsetSql}`;
  }
  buildInsertQuery({ table, values: valuesOrSelect, onConflict, returning, withList, select, overridingSystemValue_ }) {
    const valuesSqlList = [];
    const columns = table[Table.Symbol.Columns];
    const colEntries = Object.entries(columns).filter(([_, col]) => !col.shouldDisableInsert());
    const insertOrder = colEntries.map(([, column]) => sql.identifier(this.casing.getColumnCasing(column)));
    if (select) {
      const select2 = valuesOrSelect;
      if (is(select2, SQL)) {
        valuesSqlList.push(select2);
      } else {
        valuesSqlList.push(select2.getSQL());
      }
    } else {
      const values = valuesOrSelect;
      valuesSqlList.push(sql.raw("values "));
      for (const [valueIndex, value] of values.entries()) {
        const valueList = [];
        for (const [fieldName, col] of colEntries) {
          const colValue = value[fieldName];
          if (colValue === undefined || is(colValue, Param) && colValue.value === undefined) {
            if (col.defaultFn !== undefined) {
              const defaultFnResult = col.defaultFn();
              const defaultValue = is(defaultFnResult, SQL) ? defaultFnResult : sql.param(defaultFnResult, col);
              valueList.push(defaultValue);
            } else if (!col.default && col.onUpdateFn !== undefined) {
              const onUpdateFnResult = col.onUpdateFn();
              const newValue = is(onUpdateFnResult, SQL) ? onUpdateFnResult : sql.param(onUpdateFnResult, col);
              valueList.push(newValue);
            } else {
              valueList.push(sql`default`);
            }
          } else {
            valueList.push(colValue);
          }
        }
        valuesSqlList.push(valueList);
        if (valueIndex < values.length - 1) {
          valuesSqlList.push(sql`, `);
        }
      }
    }
    const withSql = this.buildWithCTE(withList);
    const valuesSql = sql.join(valuesSqlList);
    const returningSql = returning ? sql` returning ${this.buildSelection(returning, { isSingleTable: true })}` : undefined;
    const onConflictSql = onConflict ? sql` on conflict ${onConflict}` : undefined;
    const overridingSql = overridingSystemValue_ === true ? sql`overriding system value ` : undefined;
    return sql`${withSql}insert into ${table} ${insertOrder} ${overridingSql}${valuesSql}${onConflictSql}${returningSql}`;
  }
  buildRefreshMaterializedViewQuery({ view, concurrently, withNoData }) {
    const concurrentlySql = concurrently ? sql` concurrently` : undefined;
    const withNoDataSql = withNoData ? sql` with no data` : undefined;
    return sql`refresh materialized view${concurrentlySql} ${view}${withNoDataSql}`;
  }
  prepareTyping(encoder) {
    if (is(encoder, PgJsonb) || is(encoder, PgJson)) {
      return "json";
    } else if (is(encoder, PgNumeric)) {
      return "decimal";
    } else if (is(encoder, PgTime)) {
      return "time";
    } else if (is(encoder, PgTimestamp) || is(encoder, PgTimestampString)) {
      return "timestamp";
    } else if (is(encoder, PgDate) || is(encoder, PgDateString)) {
      return "date";
    } else if (is(encoder, PgUUID)) {
      return "uuid";
    } else {
      return "none";
    }
  }
  sqlToQuery(sql2, invokeSource) {
    return sql2.toQuery({
      casing: this.casing,
      escapeName: this.escapeName,
      escapeParam: this.escapeParam,
      escapeString: this.escapeString,
      prepareTyping: this.prepareTyping,
      invokeSource
    });
  }
  buildRelationalQueryWithoutPK({
    fullSchema,
    schema,
    tableNamesMap,
    table,
    tableConfig,
    queryConfig: config,
    tableAlias,
    nestedQueryRelation,
    joinOn
  }) {
    let selection = [];
    let limit, offset, orderBy = [], where;
    const joins = [];
    if (config === true) {
      const selectionEntries = Object.entries(tableConfig.columns);
      selection = selectionEntries.map(([key, value]) => ({
        dbKey: value.name,
        tsKey: key,
        field: aliasedTableColumn(value, tableAlias),
        relationTableTsKey: undefined,
        isJson: false,
        selection: []
      }));
    } else {
      const aliasedColumns = Object.fromEntries(Object.entries(tableConfig.columns).map(([key, value]) => [key, aliasedTableColumn(value, tableAlias)]));
      if (config.where) {
        const whereSql = typeof config.where === "function" ? config.where(aliasedColumns, getOperators()) : config.where;
        where = whereSql && mapColumnsInSQLToAlias(whereSql, tableAlias);
      }
      const fieldsSelection = [];
      let selectedColumns = [];
      if (config.columns) {
        let isIncludeMode = false;
        for (const [field, value] of Object.entries(config.columns)) {
          if (value === undefined) {
            continue;
          }
          if (field in tableConfig.columns) {
            if (!isIncludeMode && value === true) {
              isIncludeMode = true;
            }
            selectedColumns.push(field);
          }
        }
        if (selectedColumns.length > 0) {
          selectedColumns = isIncludeMode ? selectedColumns.filter((c) => config.columns?.[c] === true) : Object.keys(tableConfig.columns).filter((key) => !selectedColumns.includes(key));
        }
      } else {
        selectedColumns = Object.keys(tableConfig.columns);
      }
      for (const field of selectedColumns) {
        const column = tableConfig.columns[field];
        fieldsSelection.push({ tsKey: field, value: column });
      }
      let selectedRelations = [];
      if (config.with) {
        selectedRelations = Object.entries(config.with).filter((entry) => !!entry[1]).map(([tsKey, queryConfig]) => ({ tsKey, queryConfig, relation: tableConfig.relations[tsKey] }));
      }
      let extras;
      if (config.extras) {
        extras = typeof config.extras === "function" ? config.extras(aliasedColumns, { sql }) : config.extras;
        for (const [tsKey, value] of Object.entries(extras)) {
          fieldsSelection.push({
            tsKey,
            value: mapColumnsInAliasedSQLToAlias(value, tableAlias)
          });
        }
      }
      for (const { tsKey, value } of fieldsSelection) {
        selection.push({
          dbKey: is(value, SQL.Aliased) ? value.fieldAlias : tableConfig.columns[tsKey].name,
          tsKey,
          field: is(value, Column) ? aliasedTableColumn(value, tableAlias) : value,
          relationTableTsKey: undefined,
          isJson: false,
          selection: []
        });
      }
      let orderByOrig = typeof config.orderBy === "function" ? config.orderBy(aliasedColumns, getOrderByOperators()) : config.orderBy ?? [];
      if (!Array.isArray(orderByOrig)) {
        orderByOrig = [orderByOrig];
      }
      orderBy = orderByOrig.map((orderByValue) => {
        if (is(orderByValue, Column)) {
          return aliasedTableColumn(orderByValue, tableAlias);
        }
        return mapColumnsInSQLToAlias(orderByValue, tableAlias);
      });
      limit = config.limit;
      offset = config.offset;
      for (const {
        tsKey: selectedRelationTsKey,
        queryConfig: selectedRelationConfigValue,
        relation
      } of selectedRelations) {
        const normalizedRelation = normalizeRelation(schema, tableNamesMap, relation);
        const relationTableName = getTableUniqueName(relation.referencedTable);
        const relationTableTsName = tableNamesMap[relationTableName];
        const relationTableAlias = `${tableAlias}_${selectedRelationTsKey}`;
        const joinOn2 = and(...normalizedRelation.fields.map((field2, i) => eq(aliasedTableColumn(normalizedRelation.references[i], relationTableAlias), aliasedTableColumn(field2, tableAlias))));
        const builtRelation = this.buildRelationalQueryWithoutPK({
          fullSchema,
          schema,
          tableNamesMap,
          table: fullSchema[relationTableTsName],
          tableConfig: schema[relationTableTsName],
          queryConfig: is(relation, One) ? selectedRelationConfigValue === true ? { limit: 1 } : { ...selectedRelationConfigValue, limit: 1 } : selectedRelationConfigValue,
          tableAlias: relationTableAlias,
          joinOn: joinOn2,
          nestedQueryRelation: relation
        });
        const field = sql`${sql.identifier(relationTableAlias)}.${sql.identifier("data")}`.as(selectedRelationTsKey);
        joins.push({
          on: sql`true`,
          table: new Subquery(builtRelation.sql, {}, relationTableAlias),
          alias: relationTableAlias,
          joinType: "left",
          lateral: true
        });
        selection.push({
          dbKey: selectedRelationTsKey,
          tsKey: selectedRelationTsKey,
          field,
          relationTableTsKey: relationTableTsName,
          isJson: true,
          selection: builtRelation.selection
        });
      }
    }
    if (selection.length === 0) {
      throw new DrizzleError({ message: `No fields selected for table "${tableConfig.tsName}" ("${tableAlias}")` });
    }
    let result;
    where = and(joinOn, where);
    if (nestedQueryRelation) {
      let field = sql`json_build_array(${sql.join(selection.map(({ field: field2, tsKey, isJson }) => isJson ? sql`${sql.identifier(`${tableAlias}_${tsKey}`)}.${sql.identifier("data")}` : is(field2, SQL.Aliased) ? field2.sql : field2), sql`, `)})`;
      if (is(nestedQueryRelation, Many)) {
        field = sql`coalesce(json_agg(${field}${orderBy.length > 0 ? sql` order by ${sql.join(orderBy, sql`, `)}` : undefined}), '[]'::json)`;
      }
      const nestedSelection = [{
        dbKey: "data",
        tsKey: "data",
        field: field.as("data"),
        isJson: true,
        relationTableTsKey: tableConfig.tsName,
        selection
      }];
      const needsSubquery = limit !== undefined || offset !== undefined || orderBy.length > 0;
      if (needsSubquery) {
        result = this.buildSelectQuery({
          table: aliasedTable(table, tableAlias),
          fields: {},
          fieldsFlat: [{
            path: [],
            field: sql.raw("*")
          }],
          where,
          limit,
          offset,
          orderBy,
          setOperators: []
        });
        where = undefined;
        limit = undefined;
        offset = undefined;
        orderBy = [];
      } else {
        result = aliasedTable(table, tableAlias);
      }
      result = this.buildSelectQuery({
        table: is(result, PgTable) ? result : new Subquery(result, {}, tableAlias),
        fields: {},
        fieldsFlat: nestedSelection.map(({ field: field2 }) => ({
          path: [],
          field: is(field2, Column) ? aliasedTableColumn(field2, tableAlias) : field2
        })),
        joins,
        where,
        limit,
        offset,
        orderBy,
        setOperators: []
      });
    } else {
      result = this.buildSelectQuery({
        table: aliasedTable(table, tableAlias),
        fields: {},
        fieldsFlat: selection.map(({ field }) => ({
          path: [],
          field: is(field, Column) ? aliasedTableColumn(field, tableAlias) : field
        })),
        joins,
        where,
        limit,
        offset,
        orderBy,
        setOperators: []
      });
    }
    return {
      tableTsKey: tableConfig.tsName,
      sql: result,
      selection
    };
  }
}

// node_modules/drizzle-orm/query-builders/query-builder.js
class TypedQueryBuilder {
  static [entityKind] = "TypedQueryBuilder";
  getSelectedFields() {
    return this._.selectedFields;
  }
}

// node_modules/drizzle-orm/pg-core/query-builders/select.js
class PgSelectBuilder {
  static [entityKind] = "PgSelectBuilder";
  fields;
  session;
  dialect;
  withList = [];
  distinct;
  constructor(config) {
    this.fields = config.fields;
    this.session = config.session;
    this.dialect = config.dialect;
    if (config.withList) {
      this.withList = config.withList;
    }
    this.distinct = config.distinct;
  }
  authToken;
  setToken(token) {
    this.authToken = token;
    return this;
  }
  from(source) {
    const isPartialSelect = !!this.fields;
    const src = source;
    let fields;
    if (this.fields) {
      fields = this.fields;
    } else if (is(src, Subquery)) {
      fields = Object.fromEntries(Object.keys(src._.selectedFields).map((key) => [key, src[key]]));
    } else if (is(src, PgViewBase)) {
      fields = src[ViewBaseConfig].selectedFields;
    } else if (is(src, SQL)) {
      fields = {};
    } else {
      fields = getTableColumns(src);
    }
    return new PgSelectBase({
      table: src,
      fields,
      isPartialSelect,
      session: this.session,
      dialect: this.dialect,
      withList: this.withList,
      distinct: this.distinct
    }).setToken(this.authToken);
  }
}

class PgSelectQueryBuilderBase extends TypedQueryBuilder {
  static [entityKind] = "PgSelectQueryBuilder";
  _;
  config;
  joinsNotNullableMap;
  tableName;
  isPartialSelect;
  session;
  dialect;
  cacheConfig = undefined;
  usedTables = /* @__PURE__ */ new Set;
  constructor({ table, fields, isPartialSelect, session, dialect, withList, distinct }) {
    super();
    this.config = {
      withList,
      table,
      fields: { ...fields },
      distinct,
      setOperators: []
    };
    this.isPartialSelect = isPartialSelect;
    this.session = session;
    this.dialect = dialect;
    this._ = {
      selectedFields: fields,
      config: this.config
    };
    this.tableName = getTableLikeName(table);
    this.joinsNotNullableMap = typeof this.tableName === "string" ? { [this.tableName]: true } : {};
    for (const item of extractUsedTable(table))
      this.usedTables.add(item);
  }
  getUsedTables() {
    return [...this.usedTables];
  }
  createJoin(joinType, lateral) {
    return (table, on) => {
      const baseTableName = this.tableName;
      const tableName = getTableLikeName(table);
      for (const item of extractUsedTable(table))
        this.usedTables.add(item);
      if (typeof tableName === "string" && this.config.joins?.some((join) => join.alias === tableName)) {
        throw new Error(`Alias "${tableName}" is already used in this query`);
      }
      if (!this.isPartialSelect) {
        if (Object.keys(this.joinsNotNullableMap).length === 1 && typeof baseTableName === "string") {
          this.config.fields = {
            [baseTableName]: this.config.fields
          };
        }
        if (typeof tableName === "string" && !is(table, SQL)) {
          const selection = is(table, Subquery) ? table._.selectedFields : is(table, View) ? table[ViewBaseConfig].selectedFields : table[Table.Symbol.Columns];
          this.config.fields[tableName] = selection;
        }
      }
      if (typeof on === "function") {
        on = on(new Proxy(this.config.fields, new SelectionProxyHandler({ sqlAliasedBehavior: "sql", sqlBehavior: "sql" })));
      }
      if (!this.config.joins) {
        this.config.joins = [];
      }
      this.config.joins.push({ on, table, joinType, alias: tableName, lateral });
      if (typeof tableName === "string") {
        switch (joinType) {
          case "left": {
            this.joinsNotNullableMap[tableName] = false;
            break;
          }
          case "right": {
            this.joinsNotNullableMap = Object.fromEntries(Object.entries(this.joinsNotNullableMap).map(([key]) => [key, false]));
            this.joinsNotNullableMap[tableName] = true;
            break;
          }
          case "cross":
          case "inner": {
            this.joinsNotNullableMap[tableName] = true;
            break;
          }
          case "full": {
            this.joinsNotNullableMap = Object.fromEntries(Object.entries(this.joinsNotNullableMap).map(([key]) => [key, false]));
            this.joinsNotNullableMap[tableName] = false;
            break;
          }
        }
      }
      return this;
    };
  }
  leftJoin = this.createJoin("left", false);
  leftJoinLateral = this.createJoin("left", true);
  rightJoin = this.createJoin("right", false);
  innerJoin = this.createJoin("inner", false);
  innerJoinLateral = this.createJoin("inner", true);
  fullJoin = this.createJoin("full", false);
  crossJoin = this.createJoin("cross", false);
  crossJoinLateral = this.createJoin("cross", true);
  createSetOperator(type, isAll) {
    return (rightSelection) => {
      const rightSelect = typeof rightSelection === "function" ? rightSelection(getPgSetOperators()) : rightSelection;
      if (!haveSameKeys(this.getSelectedFields(), rightSelect.getSelectedFields())) {
        throw new Error("Set operator error (union / intersect / except): selected fields are not the same or are in a different order");
      }
      this.config.setOperators.push({ type, isAll, rightSelect });
      return this;
    };
  }
  union = this.createSetOperator("union", false);
  unionAll = this.createSetOperator("union", true);
  intersect = this.createSetOperator("intersect", false);
  intersectAll = this.createSetOperator("intersect", true);
  except = this.createSetOperator("except", false);
  exceptAll = this.createSetOperator("except", true);
  addSetOperators(setOperators) {
    this.config.setOperators.push(...setOperators);
    return this;
  }
  where(where) {
    if (typeof where === "function") {
      where = where(new Proxy(this.config.fields, new SelectionProxyHandler({ sqlAliasedBehavior: "sql", sqlBehavior: "sql" })));
    }
    this.config.where = where;
    return this;
  }
  having(having) {
    if (typeof having === "function") {
      having = having(new Proxy(this.config.fields, new SelectionProxyHandler({ sqlAliasedBehavior: "sql", sqlBehavior: "sql" })));
    }
    this.config.having = having;
    return this;
  }
  groupBy(...columns) {
    if (typeof columns[0] === "function") {
      const groupBy = columns[0](new Proxy(this.config.fields, new SelectionProxyHandler({ sqlAliasedBehavior: "alias", sqlBehavior: "sql" })));
      this.config.groupBy = Array.isArray(groupBy) ? groupBy : [groupBy];
    } else {
      this.config.groupBy = columns;
    }
    return this;
  }
  orderBy(...columns) {
    if (typeof columns[0] === "function") {
      const orderBy = columns[0](new Proxy(this.config.fields, new SelectionProxyHandler({ sqlAliasedBehavior: "alias", sqlBehavior: "sql" })));
      const orderByArray = Array.isArray(orderBy) ? orderBy : [orderBy];
      if (this.config.setOperators.length > 0) {
        this.config.setOperators.at(-1).orderBy = orderByArray;
      } else {
        this.config.orderBy = orderByArray;
      }
    } else {
      const orderByArray = columns;
      if (this.config.setOperators.length > 0) {
        this.config.setOperators.at(-1).orderBy = orderByArray;
      } else {
        this.config.orderBy = orderByArray;
      }
    }
    return this;
  }
  limit(limit) {
    if (this.config.setOperators.length > 0) {
      this.config.setOperators.at(-1).limit = limit;
    } else {
      this.config.limit = limit;
    }
    return this;
  }
  offset(offset) {
    if (this.config.setOperators.length > 0) {
      this.config.setOperators.at(-1).offset = offset;
    } else {
      this.config.offset = offset;
    }
    return this;
  }
  for(strength, config = {}) {
    this.config.lockingClause = { strength, config };
    return this;
  }
  getSQL() {
    return this.dialect.buildSelectQuery(this.config);
  }
  toSQL() {
    const { typings: _typings, ...rest } = this.dialect.sqlToQuery(this.getSQL());
    return rest;
  }
  as(alias) {
    const usedTables = [];
    usedTables.push(...extractUsedTable(this.config.table));
    if (this.config.joins) {
      for (const it of this.config.joins)
        usedTables.push(...extractUsedTable(it.table));
    }
    return new Proxy(new Subquery(this.getSQL(), this.config.fields, alias, false, [...new Set(usedTables)]), new SelectionProxyHandler({ alias, sqlAliasedBehavior: "alias", sqlBehavior: "error" }));
  }
  getSelectedFields() {
    return new Proxy(this.config.fields, new SelectionProxyHandler({ alias: this.tableName, sqlAliasedBehavior: "alias", sqlBehavior: "error" }));
  }
  $dynamic() {
    return this;
  }
  $withCache(config) {
    this.cacheConfig = config === undefined ? { config: {}, enable: true, autoInvalidate: true } : config === false ? { enable: false } : { enable: true, autoInvalidate: true, ...config };
    return this;
  }
}

class PgSelectBase extends PgSelectQueryBuilderBase {
  static [entityKind] = "PgSelect";
  _prepare(name) {
    const { session, config, dialect, joinsNotNullableMap, authToken, cacheConfig, usedTables } = this;
    if (!session) {
      throw new Error("Cannot execute a query on a query builder. Please use a database instance instead.");
    }
    const { fields } = config;
    return tracer.startActiveSpan("drizzle.prepareQuery", () => {
      const fieldsList = orderSelectedFields(fields);
      const query = session.prepareQuery(dialect.sqlToQuery(this.getSQL()), fieldsList, name, true, undefined, {
        type: "select",
        tables: [...usedTables]
      }, cacheConfig);
      query.joinsNotNullableMap = joinsNotNullableMap;
      return query.setToken(authToken);
    });
  }
  prepare(name) {
    return this._prepare(name);
  }
  authToken;
  setToken(token) {
    this.authToken = token;
    return this;
  }
  execute = (placeholderValues) => {
    return tracer.startActiveSpan("drizzle.operation", () => {
      return this._prepare().execute(placeholderValues, this.authToken);
    });
  };
}
applyMixins(PgSelectBase, [QueryPromise]);
function createSetOperator(type, isAll) {
  return (leftSelect, rightSelect, ...restSelects) => {
    const setOperators = [rightSelect, ...restSelects].map((select) => ({
      type,
      isAll,
      rightSelect: select
    }));
    for (const setOperator of setOperators) {
      if (!haveSameKeys(leftSelect.getSelectedFields(), setOperator.rightSelect.getSelectedFields())) {
        throw new Error("Set operator error (union / intersect / except): selected fields are not the same or are in a different order");
      }
    }
    return leftSelect.addSetOperators(setOperators);
  };
}
var getPgSetOperators = () => ({
  union,
  unionAll,
  intersect,
  intersectAll,
  except,
  exceptAll
});
var union = createSetOperator("union", false);
var unionAll = createSetOperator("union", true);
var intersect = createSetOperator("intersect", false);
var intersectAll = createSetOperator("intersect", true);
var except = createSetOperator("except", false);
var exceptAll = createSetOperator("except", true);

// node_modules/drizzle-orm/pg-core/query-builders/query-builder.js
class QueryBuilder {
  static [entityKind] = "PgQueryBuilder";
  dialect;
  dialectConfig;
  constructor(dialect) {
    this.dialect = is(dialect, PgDialect) ? dialect : undefined;
    this.dialectConfig = is(dialect, PgDialect) ? undefined : dialect;
  }
  $with = (alias, selection) => {
    const queryBuilder = this;
    const as = (qb) => {
      if (typeof qb === "function") {
        qb = qb(queryBuilder);
      }
      return new Proxy(new WithSubquery(qb.getSQL(), selection ?? ("getSelectedFields" in qb ? qb.getSelectedFields() ?? {} : {}), alias, true), new SelectionProxyHandler({ alias, sqlAliasedBehavior: "alias", sqlBehavior: "error" }));
    };
    return { as };
  };
  with(...queries) {
    const self = this;
    function select(fields) {
      return new PgSelectBuilder({
        fields: fields ?? undefined,
        session: undefined,
        dialect: self.getDialect(),
        withList: queries
      });
    }
    function selectDistinct(fields) {
      return new PgSelectBuilder({
        fields: fields ?? undefined,
        session: undefined,
        dialect: self.getDialect(),
        distinct: true
      });
    }
    function selectDistinctOn(on, fields) {
      return new PgSelectBuilder({
        fields: fields ?? undefined,
        session: undefined,
        dialect: self.getDialect(),
        distinct: { on }
      });
    }
    return { select, selectDistinct, selectDistinctOn };
  }
  select(fields) {
    return new PgSelectBuilder({
      fields: fields ?? undefined,
      session: undefined,
      dialect: this.getDialect()
    });
  }
  selectDistinct(fields) {
    return new PgSelectBuilder({
      fields: fields ?? undefined,
      session: undefined,
      dialect: this.getDialect(),
      distinct: true
    });
  }
  selectDistinctOn(on, fields) {
    return new PgSelectBuilder({
      fields: fields ?? undefined,
      session: undefined,
      dialect: this.getDialect(),
      distinct: { on }
    });
  }
  getDialect() {
    if (!this.dialect) {
      this.dialect = new PgDialect(this.dialectConfig);
    }
    return this.dialect;
  }
}

// node_modules/drizzle-orm/pg-core/view.js
class DefaultViewBuilderCore {
  constructor(name, schema) {
    this.name = name;
    this.schema = schema;
  }
  static [entityKind] = "PgDefaultViewBuilderCore";
  config = {};
  with(config) {
    this.config.with = config;
    return this;
  }
}

class ViewBuilder extends DefaultViewBuilderCore {
  static [entityKind] = "PgViewBuilder";
  as(qb) {
    if (typeof qb === "function") {
      qb = qb(new QueryBuilder);
    }
    const selectionProxy = new SelectionProxyHandler({
      alias: this.name,
      sqlBehavior: "error",
      sqlAliasedBehavior: "alias",
      replaceOriginalName: true
    });
    const aliasedSelection = new Proxy(qb.getSelectedFields(), selectionProxy);
    return new Proxy(new PgView({
      pgConfig: this.config,
      config: {
        name: this.name,
        schema: this.schema,
        selectedFields: aliasedSelection,
        query: qb.getSQL().inlineParams()
      }
    }), selectionProxy);
  }
}

class ManualViewBuilder extends DefaultViewBuilderCore {
  static [entityKind] = "PgManualViewBuilder";
  columns;
  constructor(name, columns, schema) {
    super(name, schema);
    this.columns = getTableColumns(pgTable(name, columns));
  }
  existing() {
    return new Proxy(new PgView({
      pgConfig: undefined,
      config: {
        name: this.name,
        schema: this.schema,
        selectedFields: this.columns,
        query: undefined
      }
    }), new SelectionProxyHandler({
      alias: this.name,
      sqlBehavior: "error",
      sqlAliasedBehavior: "alias",
      replaceOriginalName: true
    }));
  }
  as(query) {
    return new Proxy(new PgView({
      pgConfig: this.config,
      config: {
        name: this.name,
        schema: this.schema,
        selectedFields: this.columns,
        query: query.inlineParams()
      }
    }), new SelectionProxyHandler({
      alias: this.name,
      sqlBehavior: "error",
      sqlAliasedBehavior: "alias",
      replaceOriginalName: true
    }));
  }
}

class MaterializedViewBuilderCore {
  constructor(name, schema) {
    this.name = name;
    this.schema = schema;
  }
  static [entityKind] = "PgMaterializedViewBuilderCore";
  config = {};
  using(using) {
    this.config.using = using;
    return this;
  }
  with(config) {
    this.config.with = config;
    return this;
  }
  tablespace(tablespace) {
    this.config.tablespace = tablespace;
    return this;
  }
  withNoData() {
    this.config.withNoData = true;
    return this;
  }
}

class MaterializedViewBuilder extends MaterializedViewBuilderCore {
  static [entityKind] = "PgMaterializedViewBuilder";
  as(qb) {
    if (typeof qb === "function") {
      qb = qb(new QueryBuilder);
    }
    const selectionProxy = new SelectionProxyHandler({
      alias: this.name,
      sqlBehavior: "error",
      sqlAliasedBehavior: "alias",
      replaceOriginalName: true
    });
    const aliasedSelection = new Proxy(qb.getSelectedFields(), selectionProxy);
    return new Proxy(new PgMaterializedView({
      pgConfig: {
        with: this.config.with,
        using: this.config.using,
        tablespace: this.config.tablespace,
        withNoData: this.config.withNoData
      },
      config: {
        name: this.name,
        schema: this.schema,
        selectedFields: aliasedSelection,
        query: qb.getSQL().inlineParams()
      }
    }), selectionProxy);
  }
}

class ManualMaterializedViewBuilder extends MaterializedViewBuilderCore {
  static [entityKind] = "PgManualMaterializedViewBuilder";
  columns;
  constructor(name, columns, schema) {
    super(name, schema);
    this.columns = getTableColumns(pgTable(name, columns));
  }
  existing() {
    return new Proxy(new PgMaterializedView({
      pgConfig: {
        tablespace: this.config.tablespace,
        using: this.config.using,
        with: this.config.with,
        withNoData: this.config.withNoData
      },
      config: {
        name: this.name,
        schema: this.schema,
        selectedFields: this.columns,
        query: undefined
      }
    }), new SelectionProxyHandler({
      alias: this.name,
      sqlBehavior: "error",
      sqlAliasedBehavior: "alias",
      replaceOriginalName: true
    }));
  }
  as(query) {
    return new Proxy(new PgMaterializedView({
      pgConfig: {
        tablespace: this.config.tablespace,
        using: this.config.using,
        with: this.config.with,
        withNoData: this.config.withNoData
      },
      config: {
        name: this.name,
        schema: this.schema,
        selectedFields: this.columns,
        query: query.inlineParams()
      }
    }), new SelectionProxyHandler({
      alias: this.name,
      sqlBehavior: "error",
      sqlAliasedBehavior: "alias",
      replaceOriginalName: true
    }));
  }
}

class PgView extends PgViewBase {
  static [entityKind] = "PgView";
  [PgViewConfig];
  constructor({ pgConfig, config }) {
    super(config);
    if (pgConfig) {
      this[PgViewConfig] = {
        with: pgConfig.with
      };
    }
  }
}
var PgMaterializedViewConfig = Symbol.for("drizzle:PgMaterializedViewConfig");

class PgMaterializedView extends PgViewBase {
  static [entityKind] = "PgMaterializedView";
  [PgMaterializedViewConfig];
  constructor({ pgConfig, config }) {
    super(config);
    this[PgMaterializedViewConfig] = {
      with: pgConfig?.with,
      using: pgConfig?.using,
      tablespace: pgConfig?.tablespace,
      withNoData: pgConfig?.withNoData
    };
  }
}
function pgViewWithSchema(name, selection, schema) {
  if (selection) {
    return new ManualViewBuilder(name, selection, schema);
  }
  return new ViewBuilder(name, schema);
}
function pgMaterializedViewWithSchema(name, selection, schema) {
  if (selection) {
    return new ManualMaterializedViewBuilder(name, selection, schema);
  }
  return new MaterializedViewBuilder(name, schema);
}

// node_modules/drizzle-orm/pg-core/utils.js
function extractUsedTable(table) {
  if (is(table, PgTable)) {
    return [table[Schema] ? `${table[Schema]}.${table[Table.Symbol.BaseName]}` : table[Table.Symbol.BaseName]];
  }
  if (is(table, Subquery)) {
    return table._.usedTables ?? [];
  }
  if (is(table, SQL)) {
    return table.usedTables ?? [];
  }
  return [];
}

// node_modules/drizzle-orm/pg-core/query-builders/delete.js
class PgDeleteBase extends QueryPromise {
  constructor(table, session, dialect, withList) {
    super();
    this.session = session;
    this.dialect = dialect;
    this.config = { table, withList };
  }
  static [entityKind] = "PgDelete";
  config;
  cacheConfig;
  where(where) {
    this.config.where = where;
    return this;
  }
  returning(fields = this.config.table[Table.Symbol.Columns]) {
    this.config.returningFields = fields;
    this.config.returning = orderSelectedFields(fields);
    return this;
  }
  getSQL() {
    return this.dialect.buildDeleteQuery(this.config);
  }
  toSQL() {
    const { typings: _typings, ...rest } = this.dialect.sqlToQuery(this.getSQL());
    return rest;
  }
  _prepare(name) {
    return tracer.startActiveSpan("drizzle.prepareQuery", () => {
      return this.session.prepareQuery(this.dialect.sqlToQuery(this.getSQL()), this.config.returning, name, true, undefined, {
        type: "delete",
        tables: extractUsedTable(this.config.table)
      }, this.cacheConfig);
    });
  }
  prepare(name) {
    return this._prepare(name);
  }
  authToken;
  setToken(token) {
    this.authToken = token;
    return this;
  }
  execute = (placeholderValues) => {
    return tracer.startActiveSpan("drizzle.operation", () => {
      return this._prepare().execute(placeholderValues, this.authToken);
    });
  };
  getSelectedFields() {
    return this.config.returningFields ? new Proxy(this.config.returningFields, new SelectionProxyHandler({
      alias: getTableName(this.config.table),
      sqlAliasedBehavior: "alias",
      sqlBehavior: "error"
    })) : undefined;
  }
  $dynamic() {
    return this;
  }
}

// node_modules/drizzle-orm/pg-core/query-builders/insert.js
class PgInsertBuilder {
  constructor(table, session, dialect, withList, overridingSystemValue_) {
    this.table = table;
    this.session = session;
    this.dialect = dialect;
    this.withList = withList;
    this.overridingSystemValue_ = overridingSystemValue_;
  }
  static [entityKind] = "PgInsertBuilder";
  authToken;
  setToken(token) {
    this.authToken = token;
    return this;
  }
  overridingSystemValue() {
    this.overridingSystemValue_ = true;
    return this;
  }
  values(values) {
    values = Array.isArray(values) ? values : [values];
    if (values.length === 0) {
      throw new Error("values() must be called with at least one value");
    }
    const mappedValues = values.map((entry) => {
      const result = {};
      const cols = this.table[Table.Symbol.Columns];
      for (const colKey of Object.keys(entry)) {
        const colValue = entry[colKey];
        result[colKey] = is(colValue, SQL) ? colValue : new Param(colValue, cols[colKey]);
      }
      return result;
    });
    return new PgInsertBase(this.table, mappedValues, this.session, this.dialect, this.withList, false, this.overridingSystemValue_).setToken(this.authToken);
  }
  select(selectQuery) {
    const select = typeof selectQuery === "function" ? selectQuery(new QueryBuilder) : selectQuery;
    if (!is(select, SQL) && !haveSameKeys(this.table[Columns], select._.selectedFields)) {
      throw new Error("Insert select error: selected fields are not the same or are in a different order compared to the table definition");
    }
    return new PgInsertBase(this.table, select, this.session, this.dialect, this.withList, true);
  }
}

class PgInsertBase extends QueryPromise {
  constructor(table, values, session, dialect, withList, select, overridingSystemValue_) {
    super();
    this.session = session;
    this.dialect = dialect;
    this.config = { table, values, withList, select, overridingSystemValue_ };
  }
  static [entityKind] = "PgInsert";
  config;
  cacheConfig;
  returning(fields = this.config.table[Table.Symbol.Columns]) {
    this.config.returningFields = fields;
    this.config.returning = orderSelectedFields(fields);
    return this;
  }
  onConflictDoNothing(config = {}) {
    if (config.target === undefined) {
      this.config.onConflict = sql`do nothing`;
    } else {
      let targetColumn = "";
      targetColumn = Array.isArray(config.target) ? config.target.map((it) => this.dialect.escapeName(this.dialect.casing.getColumnCasing(it))).join(",") : this.dialect.escapeName(this.dialect.casing.getColumnCasing(config.target));
      const whereSql = config.where ? sql` where ${config.where}` : undefined;
      this.config.onConflict = sql`(${sql.raw(targetColumn)})${whereSql} do nothing`;
    }
    return this;
  }
  onConflictDoUpdate(config) {
    if (config.where && (config.targetWhere || config.setWhere)) {
      throw new Error('You cannot use both "where" and "targetWhere"/"setWhere" at the same time - "where" is deprecated, use "targetWhere" or "setWhere" instead.');
    }
    const whereSql = config.where ? sql` where ${config.where}` : undefined;
    const targetWhereSql = config.targetWhere ? sql` where ${config.targetWhere}` : undefined;
    const setWhereSql = config.setWhere ? sql` where ${config.setWhere}` : undefined;
    const setSql = this.dialect.buildUpdateSet(this.config.table, mapUpdateSet(this.config.table, config.set));
    let targetColumn = "";
    targetColumn = Array.isArray(config.target) ? config.target.map((it) => this.dialect.escapeName(this.dialect.casing.getColumnCasing(it))).join(",") : this.dialect.escapeName(this.dialect.casing.getColumnCasing(config.target));
    this.config.onConflict = sql`(${sql.raw(targetColumn)})${targetWhereSql} do update set ${setSql}${whereSql}${setWhereSql}`;
    return this;
  }
  getSQL() {
    return this.dialect.buildInsertQuery(this.config);
  }
  toSQL() {
    const { typings: _typings, ...rest } = this.dialect.sqlToQuery(this.getSQL());
    return rest;
  }
  _prepare(name) {
    return tracer.startActiveSpan("drizzle.prepareQuery", () => {
      return this.session.prepareQuery(this.dialect.sqlToQuery(this.getSQL()), this.config.returning, name, true, undefined, {
        type: "insert",
        tables: extractUsedTable(this.config.table)
      }, this.cacheConfig);
    });
  }
  prepare(name) {
    return this._prepare(name);
  }
  authToken;
  setToken(token) {
    this.authToken = token;
    return this;
  }
  execute = (placeholderValues) => {
    return tracer.startActiveSpan("drizzle.operation", () => {
      return this._prepare().execute(placeholderValues, this.authToken);
    });
  };
  getSelectedFields() {
    return this.config.returningFields ? new Proxy(this.config.returningFields, new SelectionProxyHandler({
      alias: getTableName(this.config.table),
      sqlAliasedBehavior: "alias",
      sqlBehavior: "error"
    })) : undefined;
  }
  $dynamic() {
    return this;
  }
}

// node_modules/drizzle-orm/pg-core/query-builders/refresh-materialized-view.js
class PgRefreshMaterializedView extends QueryPromise {
  constructor(view, session, dialect) {
    super();
    this.session = session;
    this.dialect = dialect;
    this.config = { view };
  }
  static [entityKind] = "PgRefreshMaterializedView";
  config;
  concurrently() {
    if (this.config.withNoData !== undefined) {
      throw new Error("Cannot use concurrently and withNoData together");
    }
    this.config.concurrently = true;
    return this;
  }
  withNoData() {
    if (this.config.concurrently !== undefined) {
      throw new Error("Cannot use concurrently and withNoData together");
    }
    this.config.withNoData = true;
    return this;
  }
  getSQL() {
    return this.dialect.buildRefreshMaterializedViewQuery(this.config);
  }
  toSQL() {
    const { typings: _typings, ...rest } = this.dialect.sqlToQuery(this.getSQL());
    return rest;
  }
  _prepare(name) {
    return tracer.startActiveSpan("drizzle.prepareQuery", () => {
      return this.session.prepareQuery(this.dialect.sqlToQuery(this.getSQL()), undefined, name, true);
    });
  }
  prepare(name) {
    return this._prepare(name);
  }
  authToken;
  setToken(token) {
    this.authToken = token;
    return this;
  }
  execute = (placeholderValues) => {
    return tracer.startActiveSpan("drizzle.operation", () => {
      return this._prepare().execute(placeholderValues, this.authToken);
    });
  };
}

// node_modules/drizzle-orm/pg-core/query-builders/update.js
class PgUpdateBuilder {
  constructor(table, session, dialect, withList) {
    this.table = table;
    this.session = session;
    this.dialect = dialect;
    this.withList = withList;
  }
  static [entityKind] = "PgUpdateBuilder";
  authToken;
  setToken(token) {
    this.authToken = token;
    return this;
  }
  set(values) {
    return new PgUpdateBase(this.table, mapUpdateSet(this.table, values), this.session, this.dialect, this.withList).setToken(this.authToken);
  }
}

class PgUpdateBase extends QueryPromise {
  constructor(table, set, session, dialect, withList) {
    super();
    this.session = session;
    this.dialect = dialect;
    this.config = { set, table, withList, joins: [] };
    this.tableName = getTableLikeName(table);
    this.joinsNotNullableMap = typeof this.tableName === "string" ? { [this.tableName]: true } : {};
  }
  static [entityKind] = "PgUpdate";
  config;
  tableName;
  joinsNotNullableMap;
  cacheConfig;
  from(source) {
    const src = source;
    const tableName = getTableLikeName(src);
    if (typeof tableName === "string") {
      this.joinsNotNullableMap[tableName] = true;
    }
    this.config.from = src;
    return this;
  }
  getTableLikeFields(table) {
    if (is(table, PgTable)) {
      return table[Table.Symbol.Columns];
    } else if (is(table, Subquery)) {
      return table._.selectedFields;
    }
    return table[ViewBaseConfig].selectedFields;
  }
  createJoin(joinType) {
    return (table, on) => {
      const tableName = getTableLikeName(table);
      if (typeof tableName === "string" && this.config.joins.some((join) => join.alias === tableName)) {
        throw new Error(`Alias "${tableName}" is already used in this query`);
      }
      if (typeof on === "function") {
        const from = this.config.from && !is(this.config.from, SQL) ? this.getTableLikeFields(this.config.from) : undefined;
        on = on(new Proxy(this.config.table[Table.Symbol.Columns], new SelectionProxyHandler({ sqlAliasedBehavior: "sql", sqlBehavior: "sql" })), from && new Proxy(from, new SelectionProxyHandler({ sqlAliasedBehavior: "sql", sqlBehavior: "sql" })));
      }
      this.config.joins.push({ on, table, joinType, alias: tableName });
      if (typeof tableName === "string") {
        switch (joinType) {
          case "left": {
            this.joinsNotNullableMap[tableName] = false;
            break;
          }
          case "right": {
            this.joinsNotNullableMap = Object.fromEntries(Object.entries(this.joinsNotNullableMap).map(([key]) => [key, false]));
            this.joinsNotNullableMap[tableName] = true;
            break;
          }
          case "inner": {
            this.joinsNotNullableMap[tableName] = true;
            break;
          }
          case "full": {
            this.joinsNotNullableMap = Object.fromEntries(Object.entries(this.joinsNotNullableMap).map(([key]) => [key, false]));
            this.joinsNotNullableMap[tableName] = false;
            break;
          }
        }
      }
      return this;
    };
  }
  leftJoin = this.createJoin("left");
  rightJoin = this.createJoin("right");
  innerJoin = this.createJoin("inner");
  fullJoin = this.createJoin("full");
  where(where) {
    this.config.where = where;
    return this;
  }
  returning(fields) {
    if (!fields) {
      fields = Object.assign({}, this.config.table[Table.Symbol.Columns]);
      if (this.config.from) {
        const tableName = getTableLikeName(this.config.from);
        if (typeof tableName === "string" && this.config.from && !is(this.config.from, SQL)) {
          const fromFields = this.getTableLikeFields(this.config.from);
          fields[tableName] = fromFields;
        }
        for (const join of this.config.joins) {
          const tableName2 = getTableLikeName(join.table);
          if (typeof tableName2 === "string" && !is(join.table, SQL)) {
            const fromFields = this.getTableLikeFields(join.table);
            fields[tableName2] = fromFields;
          }
        }
      }
    }
    this.config.returningFields = fields;
    this.config.returning = orderSelectedFields(fields);
    return this;
  }
  getSQL() {
    return this.dialect.buildUpdateQuery(this.config);
  }
  toSQL() {
    const { typings: _typings, ...rest } = this.dialect.sqlToQuery(this.getSQL());
    return rest;
  }
  _prepare(name) {
    const query = this.session.prepareQuery(this.dialect.sqlToQuery(this.getSQL()), this.config.returning, name, true, undefined, {
      type: "insert",
      tables: extractUsedTable(this.config.table)
    }, this.cacheConfig);
    query.joinsNotNullableMap = this.joinsNotNullableMap;
    return query;
  }
  prepare(name) {
    return this._prepare(name);
  }
  authToken;
  setToken(token) {
    this.authToken = token;
    return this;
  }
  execute = (placeholderValues) => {
    return this._prepare().execute(placeholderValues, this.authToken);
  };
  getSelectedFields() {
    return this.config.returningFields ? new Proxy(this.config.returningFields, new SelectionProxyHandler({
      alias: getTableName(this.config.table),
      sqlAliasedBehavior: "alias",
      sqlBehavior: "error"
    })) : undefined;
  }
  $dynamic() {
    return this;
  }
}

// node_modules/drizzle-orm/pg-core/query-builders/count.js
class PgCountBuilder extends SQL {
  constructor(params) {
    super(PgCountBuilder.buildEmbeddedCount(params.source, params.filters).queryChunks);
    this.params = params;
    this.mapWith(Number);
    this.session = params.session;
    this.sql = PgCountBuilder.buildCount(params.source, params.filters);
  }
  sql;
  token;
  static [entityKind] = "PgCountBuilder";
  [Symbol.toStringTag] = "PgCountBuilder";
  session;
  static buildEmbeddedCount(source, filters) {
    return sql`(select count(*) from ${source}${sql.raw(" where ").if(filters)}${filters})`;
  }
  static buildCount(source, filters) {
    return sql`select count(*) as count from ${source}${sql.raw(" where ").if(filters)}${filters};`;
  }
  setToken(token) {
    this.token = token;
    return this;
  }
  then(onfulfilled, onrejected) {
    return Promise.resolve(this.session.count(this.sql, this.token)).then(onfulfilled, onrejected);
  }
  catch(onRejected) {
    return this.then(undefined, onRejected);
  }
  finally(onFinally) {
    return this.then((value) => {
      onFinally?.();
      return value;
    }, (reason) => {
      onFinally?.();
      throw reason;
    });
  }
}

// node_modules/drizzle-orm/pg-core/query-builders/query.js
class RelationalQueryBuilder {
  constructor(fullSchema, schema, tableNamesMap, table, tableConfig, dialect, session) {
    this.fullSchema = fullSchema;
    this.schema = schema;
    this.tableNamesMap = tableNamesMap;
    this.table = table;
    this.tableConfig = tableConfig;
    this.dialect = dialect;
    this.session = session;
  }
  static [entityKind] = "PgRelationalQueryBuilder";
  findMany(config) {
    return new PgRelationalQuery(this.fullSchema, this.schema, this.tableNamesMap, this.table, this.tableConfig, this.dialect, this.session, config ? config : {}, "many");
  }
  findFirst(config) {
    return new PgRelationalQuery(this.fullSchema, this.schema, this.tableNamesMap, this.table, this.tableConfig, this.dialect, this.session, config ? { ...config, limit: 1 } : { limit: 1 }, "first");
  }
}

class PgRelationalQuery extends QueryPromise {
  constructor(fullSchema, schema, tableNamesMap, table, tableConfig, dialect, session, config, mode) {
    super();
    this.fullSchema = fullSchema;
    this.schema = schema;
    this.tableNamesMap = tableNamesMap;
    this.table = table;
    this.tableConfig = tableConfig;
    this.dialect = dialect;
    this.session = session;
    this.config = config;
    this.mode = mode;
  }
  static [entityKind] = "PgRelationalQuery";
  _prepare(name) {
    return tracer.startActiveSpan("drizzle.prepareQuery", () => {
      const { query, builtQuery } = this._toSQL();
      return this.session.prepareQuery(builtQuery, undefined, name, true, (rawRows, mapColumnValue) => {
        const rows = rawRows.map((row) => mapRelationalRow(this.schema, this.tableConfig, row, query.selection, mapColumnValue));
        if (this.mode === "first") {
          return rows[0];
        }
        return rows;
      });
    });
  }
  prepare(name) {
    return this._prepare(name);
  }
  _getQuery() {
    return this.dialect.buildRelationalQueryWithoutPK({
      fullSchema: this.fullSchema,
      schema: this.schema,
      tableNamesMap: this.tableNamesMap,
      table: this.table,
      tableConfig: this.tableConfig,
      queryConfig: this.config,
      tableAlias: this.tableConfig.tsName
    });
  }
  getSQL() {
    return this._getQuery().sql;
  }
  _toSQL() {
    const query = this._getQuery();
    const builtQuery = this.dialect.sqlToQuery(query.sql);
    return { query, builtQuery };
  }
  toSQL() {
    return this._toSQL().builtQuery;
  }
  authToken;
  setToken(token) {
    this.authToken = token;
    return this;
  }
  execute() {
    return tracer.startActiveSpan("drizzle.operation", () => {
      return this._prepare().execute(undefined, this.authToken);
    });
  }
}

// node_modules/drizzle-orm/pg-core/query-builders/raw.js
class PgRaw extends QueryPromise {
  constructor(execute, sql, query, mapBatchResult) {
    super();
    this.execute = execute;
    this.sql = sql;
    this.query = query;
    this.mapBatchResult = mapBatchResult;
  }
  static [entityKind] = "PgRaw";
  getSQL() {
    return this.sql;
  }
  getQuery() {
    return this.query;
  }
  mapResult(result, isFromBatch) {
    return isFromBatch ? this.mapBatchResult(result) : result;
  }
  _prepare() {
    return this;
  }
  isResponseInArrayMode() {
    return false;
  }
}

// node_modules/drizzle-orm/pg-core/db.js
class PgDatabase {
  constructor(dialect, session, schema) {
    this.dialect = dialect;
    this.session = session;
    this._ = schema ? {
      schema: schema.schema,
      fullSchema: schema.fullSchema,
      tableNamesMap: schema.tableNamesMap,
      session
    } : {
      schema: undefined,
      fullSchema: {},
      tableNamesMap: {},
      session
    };
    this.query = {};
    if (this._.schema) {
      for (const [tableName, columns] of Object.entries(this._.schema)) {
        this.query[tableName] = new RelationalQueryBuilder(schema.fullSchema, this._.schema, this._.tableNamesMap, schema.fullSchema[tableName], columns, dialect, session);
      }
    }
    this.$cache = { invalidate: async (_params) => {} };
  }
  static [entityKind] = "PgDatabase";
  query;
  $with = (alias, selection) => {
    const self = this;
    const as = (qb) => {
      if (typeof qb === "function") {
        qb = qb(new QueryBuilder(self.dialect));
      }
      return new Proxy(new WithSubquery(qb.getSQL(), selection ?? ("getSelectedFields" in qb ? qb.getSelectedFields() ?? {} : {}), alias, true), new SelectionProxyHandler({ alias, sqlAliasedBehavior: "alias", sqlBehavior: "error" }));
    };
    return { as };
  };
  $count(source, filters) {
    return new PgCountBuilder({ source, filters, session: this.session });
  }
  $cache;
  with(...queries) {
    const self = this;
    function select(fields) {
      return new PgSelectBuilder({
        fields: fields ?? undefined,
        session: self.session,
        dialect: self.dialect,
        withList: queries
      });
    }
    function selectDistinct(fields) {
      return new PgSelectBuilder({
        fields: fields ?? undefined,
        session: self.session,
        dialect: self.dialect,
        withList: queries,
        distinct: true
      });
    }
    function selectDistinctOn(on, fields) {
      return new PgSelectBuilder({
        fields: fields ?? undefined,
        session: self.session,
        dialect: self.dialect,
        withList: queries,
        distinct: { on }
      });
    }
    function update(table) {
      return new PgUpdateBuilder(table, self.session, self.dialect, queries);
    }
    function insert(table) {
      return new PgInsertBuilder(table, self.session, self.dialect, queries);
    }
    function delete_(table) {
      return new PgDeleteBase(table, self.session, self.dialect, queries);
    }
    return { select, selectDistinct, selectDistinctOn, update, insert, delete: delete_ };
  }
  select(fields) {
    return new PgSelectBuilder({
      fields: fields ?? undefined,
      session: this.session,
      dialect: this.dialect
    });
  }
  selectDistinct(fields) {
    return new PgSelectBuilder({
      fields: fields ?? undefined,
      session: this.session,
      dialect: this.dialect,
      distinct: true
    });
  }
  selectDistinctOn(on, fields) {
    return new PgSelectBuilder({
      fields: fields ?? undefined,
      session: this.session,
      dialect: this.dialect,
      distinct: { on }
    });
  }
  update(table) {
    return new PgUpdateBuilder(table, this.session, this.dialect);
  }
  insert(table) {
    return new PgInsertBuilder(table, this.session, this.dialect);
  }
  delete(table) {
    return new PgDeleteBase(table, this.session, this.dialect);
  }
  refreshMaterializedView(view) {
    return new PgRefreshMaterializedView(view, this.session, this.dialect);
  }
  authToken;
  execute(query) {
    const sequel = typeof query === "string" ? sql.raw(query) : query.getSQL();
    const builtQuery = this.dialect.sqlToQuery(sequel);
    const prepared = this.session.prepareQuery(builtQuery, undefined, undefined, false);
    return new PgRaw(() => prepared.execute(undefined, this.authToken), sequel, builtQuery, (result) => prepared.mapResult(result, true));
  }
  transaction(transaction, config) {
    return this.session.transaction(transaction, config);
  }
}

// node_modules/drizzle-orm/cache/core/cache.js
class Cache {
  static [entityKind] = "Cache";
}

class NoopCache extends Cache {
  strategy() {
    return "all";
  }
  static [entityKind] = "NoopCache";
  async get(_key) {
    return;
  }
  async put(_hashedQuery, _response, _tables, _config) {}
  async onMutate(_params) {}
}
async function hashQuery(sql, params) {
  const dataToHash = `${sql}-${JSON.stringify(params)}`;
  const encoder = new TextEncoder;
  const data = encoder.encode(dataToHash);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  const hashArray = [...new Uint8Array(hashBuffer)];
  const hashHex = hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
  return hashHex;
}

// node_modules/drizzle-orm/pg-core/sequence.js
class PgSequence {
  constructor(seqName, seqOptions, schema) {
    this.seqName = seqName;
    this.seqOptions = seqOptions;
    this.schema = schema;
  }
  static [entityKind] = "PgSequence";
}
function pgSequenceWithSchema(name, options, schema) {
  return new PgSequence(name, options, schema);
}

// node_modules/drizzle-orm/pg-core/schema.js
class PgSchema {
  constructor(schemaName) {
    this.schemaName = schemaName;
  }
  static [entityKind] = "PgSchema";
  table = (name, columns, extraConfig) => {
    return pgTableWithSchema(name, columns, extraConfig, this.schemaName);
  };
  view = (name, columns) => {
    return pgViewWithSchema(name, columns, this.schemaName);
  };
  materializedView = (name, columns) => {
    return pgMaterializedViewWithSchema(name, columns, this.schemaName);
  };
  enum(enumName, input) {
    return Array.isArray(input) ? pgEnumWithSchema(enumName, [...input], this.schemaName) : pgEnumObjectWithSchema(enumName, input, this.schemaName);
  }
  sequence = (name, options) => {
    return pgSequenceWithSchema(name, options, this.schemaName);
  };
  getSQL() {
    return new SQL([sql.identifier(this.schemaName)]);
  }
  shouldOmitSQLParens() {
    return true;
  }
}
function pgSchema(name) {
  if (name === "public") {
    throw new Error(`You can't specify 'public' as schema name. Postgres is using public schema by default. If you want to use 'public' schema, just use pgTable() instead of creating a schema`);
  }
  return new PgSchema(name);
}

// node_modules/drizzle-orm/pg-core/session.js
class PgPreparedQuery {
  constructor(query, cache, queryMetadata, cacheConfig) {
    this.query = query;
    this.cache = cache;
    this.queryMetadata = queryMetadata;
    this.cacheConfig = cacheConfig;
    if (cache && cache.strategy() === "all" && cacheConfig === undefined) {
      this.cacheConfig = { enable: true, autoInvalidate: true };
    }
    if (!this.cacheConfig?.enable) {
      this.cacheConfig = undefined;
    }
  }
  authToken;
  getQuery() {
    return this.query;
  }
  mapResult(response, _isFromBatch) {
    return response;
  }
  setToken(token) {
    this.authToken = token;
    return this;
  }
  static [entityKind] = "PgPreparedQuery";
  joinsNotNullableMap;
  async queryWithCache(queryString, params, query) {
    if (this.cache === undefined || is(this.cache, NoopCache) || this.queryMetadata === undefined) {
      try {
        return await query();
      } catch (e) {
        throw new DrizzleQueryError(queryString, params, e);
      }
    }
    if (this.cacheConfig && !this.cacheConfig.enable) {
      try {
        return await query();
      } catch (e) {
        throw new DrizzleQueryError(queryString, params, e);
      }
    }
    if ((this.queryMetadata.type === "insert" || this.queryMetadata.type === "update" || this.queryMetadata.type === "delete") && this.queryMetadata.tables.length > 0) {
      try {
        const [res] = await Promise.all([
          query(),
          this.cache.onMutate({ tables: this.queryMetadata.tables })
        ]);
        return res;
      } catch (e) {
        throw new DrizzleQueryError(queryString, params, e);
      }
    }
    if (!this.cacheConfig) {
      try {
        return await query();
      } catch (e) {
        throw new DrizzleQueryError(queryString, params, e);
      }
    }
    if (this.queryMetadata.type === "select") {
      const fromCache = await this.cache.get(this.cacheConfig.tag ?? await hashQuery(queryString, params), this.queryMetadata.tables, this.cacheConfig.tag !== undefined, this.cacheConfig.autoInvalidate);
      if (fromCache === undefined) {
        let result;
        try {
          result = await query();
        } catch (e) {
          throw new DrizzleQueryError(queryString, params, e);
        }
        await this.cache.put(this.cacheConfig.tag ?? await hashQuery(queryString, params), result, this.cacheConfig.autoInvalidate ? this.queryMetadata.tables : [], this.cacheConfig.tag !== undefined, this.cacheConfig.config);
        return result;
      }
      return fromCache;
    }
    try {
      return await query();
    } catch (e) {
      throw new DrizzleQueryError(queryString, params, e);
    }
  }
}

class PgSession {
  constructor(dialect) {
    this.dialect = dialect;
  }
  static [entityKind] = "PgSession";
  execute(query, token) {
    return tracer.startActiveSpan("drizzle.operation", () => {
      const prepared = tracer.startActiveSpan("drizzle.prepareQuery", () => {
        return this.prepareQuery(this.dialect.sqlToQuery(query), undefined, undefined, false);
      });
      return prepared.setToken(token).execute(undefined, token);
    });
  }
  all(query) {
    return this.prepareQuery(this.dialect.sqlToQuery(query), undefined, undefined, false).all();
  }
  async count(sql2, token) {
    const res = await this.execute(sql2, token);
    return Number(res[0]["count"]);
  }
}

class PgTransaction extends PgDatabase {
  constructor(dialect, session, schema, nestedIndex = 0) {
    super(dialect, session, schema);
    this.schema = schema;
    this.nestedIndex = nestedIndex;
  }
  static [entityKind] = "PgTransaction";
  rollback() {
    throw new TransactionRollbackError;
  }
  getTransactionConfigSQL(config) {
    const chunks = [];
    if (config.isolationLevel) {
      chunks.push(`isolation level ${config.isolationLevel}`);
    }
    if (config.accessMode) {
      chunks.push(config.accessMode);
    }
    if (typeof config.deferrable === "boolean") {
      chunks.push(config.deferrable ? "deferrable" : "not deferrable");
    }
    return sql.raw(chunks.join(" "));
  }
  setTransaction(config) {
    return this.session.execute(sql`set transaction ${this.getTransactionConfigSQL(config)}`);
  }
}

// node_modules/drizzle-orm/bun-sql/session.js
class BunSQLPreparedQuery extends PgPreparedQuery {
  constructor(client, queryString, params, logger, cache, queryMetadata, cacheConfig, fields, _isResponseInArrayMode, customResultMapper) {
    super({ sql: queryString, params }, cache, queryMetadata, cacheConfig);
    this.client = client;
    this.queryString = queryString;
    this.params = params;
    this.logger = logger;
    this.fields = fields;
    this._isResponseInArrayMode = _isResponseInArrayMode;
    this.customResultMapper = customResultMapper;
  }
  static [entityKind] = "BunSQLPreparedQuery";
  async execute(placeholderValues = {}) {
    return tracer.startActiveSpan("drizzle.execute", async (span) => {
      const params = fillPlaceholders(this.params, placeholderValues);
      span?.setAttributes({
        "drizzle.query.text": this.queryString,
        "drizzle.query.params": JSON.stringify(params)
      });
      this.logger.logQuery(this.queryString, params);
      const { fields, queryString: query, client, joinsNotNullableMap, customResultMapper } = this;
      if (!fields && !customResultMapper) {
        return tracer.startActiveSpan("drizzle.driver.execute", async () => {
          return await this.queryWithCache(query, params, async () => {
            return await client.unsafe(query, params);
          });
        });
      }
      const rows = await tracer.startActiveSpan("drizzle.driver.execute", async () => {
        span?.setAttributes({
          "drizzle.query.text": query,
          "drizzle.query.params": JSON.stringify(params)
        });
        return await this.queryWithCache(query, params, async () => {
          return client.unsafe(query, params).values();
        });
      });
      return tracer.startActiveSpan("drizzle.mapResponse", () => {
        return customResultMapper ? customResultMapper(rows) : rows.map((row) => mapResultRow(fields, row, joinsNotNullableMap));
      });
    });
  }
  all(placeholderValues = {}) {
    return tracer.startActiveSpan("drizzle.execute", async (span) => {
      const params = fillPlaceholders(this.params, placeholderValues);
      span?.setAttributes({
        "drizzle.query.text": this.queryString,
        "drizzle.query.params": JSON.stringify(params)
      });
      this.logger.logQuery(this.queryString, params);
      return tracer.startActiveSpan("drizzle.driver.execute", async () => {
        span?.setAttributes({
          "drizzle.query.text": this.queryString,
          "drizzle.query.params": JSON.stringify(params)
        });
        return await this.queryWithCache(this.queryString, params, async () => {
          return await this.client.unsafe(this.queryString, params);
        });
      });
    });
  }
  isResponseInArrayMode() {
    return this._isResponseInArrayMode;
  }
}

class BunSQLSession extends PgSession {
  constructor(client, dialect, schema, options = {}) {
    super(dialect);
    this.client = client;
    this.schema = schema;
    this.options = options;
    this.logger = options.logger ?? new NoopLogger;
    this.cache = options.cache ?? new NoopCache;
  }
  static [entityKind] = "BunSQLSession";
  logger;
  cache;
  prepareQuery(query, fields, name, isResponseInArrayMode, customResultMapper, queryMetadata, cacheConfig) {
    return new BunSQLPreparedQuery(this.client, query.sql, query.params, this.logger, this.cache, queryMetadata, cacheConfig, fields, isResponseInArrayMode, customResultMapper);
  }
  query(query, params) {
    this.logger.logQuery(query, params);
    return this.client.unsafe(query, params).values();
  }
  queryObjects(query, params) {
    return this.client.unsafe(query, params);
  }
  transaction(transaction, config) {
    return this.client.begin(async (client) => {
      const session = new BunSQLSession(client, this.dialect, this.schema, this.options);
      const tx = new BunSQLTransaction(this.dialect, session, this.schema);
      if (config) {
        await tx.setTransaction(config);
      }
      return transaction(tx);
    });
  }
}

class BunSQLTransaction extends PgTransaction {
  constructor(dialect, session, schema, nestedIndex = 0) {
    super(dialect, session, schema, nestedIndex);
    this.session = session;
  }
  static [entityKind] = "BunSQLTransaction";
  transaction(transaction) {
    return this.session.client.savepoint((client) => {
      const session = new BunSQLSession(client, this.dialect, this.schema, this.session.options);
      const tx = new BunSQLTransaction(this.dialect, session, this.schema);
      return transaction(tx);
    });
  }
}

// node_modules/drizzle-orm/bun-sql/driver.js
class BunSQLDatabase extends PgDatabase {
  static [entityKind] = "BunSQLDatabase";
}
function construct(client, config = {}) {
  const dialect = new PgDialect({ casing: config.casing });
  let logger;
  if (config.logger === true) {
    logger = new DefaultLogger;
  } else if (config.logger !== false) {
    logger = config.logger;
  }
  let schema;
  if (config.schema) {
    const tablesConfig = extractTablesRelationalConfig(config.schema, createTableRelationsHelpers);
    schema = {
      fullSchema: config.schema,
      schema: tablesConfig.tables,
      tableNamesMap: tablesConfig.tableNamesMap
    };
  }
  const session = new BunSQLSession(client, dialect, schema, { logger, cache: config.cache });
  const db = new BunSQLDatabase(dialect, session, schema);
  db.$client = client;
  db.$cache = config.cache;
  if (db.$cache) {
    db.$cache["invalidate"] = config.cache?.onMutate;
  }
  return db;
}
function drizzle(...params) {
  if (typeof params[0] === "string") {
    const instance = new SQL2(params[0]);
    return construct(instance, params[1]);
  }
  if (isConfig(params[0])) {
    const { connection, client, ...drizzleConfig } = params[0];
    if (client)
      return construct(client, drizzleConfig);
    if (typeof connection === "object" && connection.url !== undefined) {
      const { url, ...config } = connection;
      const instance2 = new SQL2({ url, ...config });
      return construct(instance2, drizzleConfig);
    }
    const instance = new SQL2(connection);
    return construct(instance, drizzleConfig);
  }
  return construct(params[0], params[1]);
}
((drizzle2) => {
  function mock(config) {
    return construct({
      options: {
        parsers: {},
        serializers: {}
      }
    }, config);
  }
  drizzle2.mock = mock;
})(drizzle || (drizzle = {}));

// server/src/schema.ts
var consoleSchema = pgSchema("operator_console");
var epochMillis = customType({
  dataType: () => "bigint",
  toDriver: (value) => String(value.getTime()),
  fromDriver: (value) => new Date(Number(value))
});
var storedBoolean = customType({
  dataType: () => "integer",
  toDriver: (value) => value ? 1 : 0,
  fromDriver: (value) => Number(value) === 1
});
var settings = consoleSchema.table("settings", {
  id: integer("id").primaryKey(),
  graceSeconds: integer("grace_seconds").notNull(),
  holdSeconds: integer("hold_seconds").notNull(),
  rackFull: integer("rack_full").notNull(),
  confidence: doublePrecision("confidence").notNull(),
  ptsPlus: integer("pts_plus").notNull(),
  ptsMinus: integer("pts_minus").notNull(),
  borrowWindowSeconds: integer("borrow_window_seconds").notNull(),
  digestTime: text("digest_time").notNull(),
  digestEmail: text("digest_email").notNull(),
  ledShowMisses: storedBoolean("led_show_misses").notNull().default(false),
  scoringMode: text("scoring_mode").notNull(),
  updatedAt: epochMillis("updated_at").notNull().$defaultFn(() => new Date)
});
var members = consoleSchema.table("members", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  name: text("name").notNull(),
  tier: text("tier").notNull(),
  color: text("color").notNull(),
  pts: integer("pts").notNull().default(0),
  returns: integer("returns").notNull().default(0),
  missed: integer("missed").notNull().default(0),
  recoveries: integer("recoveries").notNull().default(0),
  rate: doublePrecision("rate").notNull().default(0),
  phone: text("phone").notNull().default(""),
  email: text("email").notNull().default(""),
  memberSince: text("member_since").notNull().default(""),
  zone: text("zone").notNull().default("Dumbbell Rack Area"),
  faceEnrolled: storedBoolean("face_enrolled").notNull().default(true),
  photoFront: text("photo_front").notNull().default(""),
  photoRight: text("photo_right").notNull().default(""),
  photoLeft: text("photo_left").notNull().default(""),
  trackAcross: storedBoolean("track_across").notNull().default(true),
  scoringEnabled: storedBoolean("scoring_enabled").notNull().default(true),
  showOnLed: storedBoolean("show_on_led").notNull().default(true),
  createdAt: epochMillis("created_at").notNull().$defaultFn(() => new Date)
});
var events = consoleSchema.table("events", {
  id: text("id").primaryKey(),
  timeLabel: text("time_label").notNull(),
  verifiedMemberId: integer("verified_member_id").references(() => members.id, { onDelete: "set null" }),
  suggestedMemberId: integer("suggested_member_id").references(() => members.id, { onDelete: "set null" }),
  memberName: text("member_name").notNull(),
  zone: text("zone").notNull(),
  equip: text("equip").notNull(),
  type: text("type", { enum: ["take", "return", "missing", "restored"] }).notNull(),
  status: text("status", {
    enum: ["pending", "confirmed", "escalated"]
  }).notNull(),
  pts: integer("pts").notNull(),
  conf: doublePrecision("conf").notNull(),
  dur: text("dur").notNull(),
  img: text("img").notNull().default("rack-closeup"),
  clip: text("clip").notNull().default(""),
  clipStart: doublePrecision("clip_start"),
  clipEnd: doublePrecision("clip_end"),
  source: text("source").notNull().default("pipeline"),
  createdAt: epochMillis("created_at").notNull().$defaultFn(() => new Date)
});
var liveEventBatches = consoleSchema.table("live_event_batches", {
  requestId: text("request_id").primaryKey(),
  payload: text("payload").notNull(),
  idsJson: text("ids_json").notNull()
});
var portraitCleanup = consoleSchema.table("portrait_cleanup", {
  memberId: integer("member_id").primaryKey(),
  createdAt: epochMillis("created_at").notNull().$defaultFn(() => new Date)
});
var dailyLogs = consoleSchema.table("daily_logs", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  dateLabel: text("date_label").notNull(),
  events: integer("events").notNull(),
  plus: integer("plus").notNull(),
  minus: integer("minus").notNull(),
  rate: doublePrecision("rate").notNull(),
  status: text("status").notNull()
});
var evalRuns = consoleSchema.table("eval_runs", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  runKey: text("run_key").unique(),
  sourceName: text("source_name").notNull(),
  videoName: text("video_name").notNull().default(""),
  rackFull: integer("rack_full").notNull(),
  holdSeconds: integer("hold_seconds").notNull(),
  graceSeconds: integer("grace_seconds").notNull(),
  sampleCount: integer("sample_count").notNull(),
  durationSec: doublePrecision("duration_sec").notNull(),
  rawTransitions: integer("raw_transitions").notNull(),
  heldTransitions: integer("held_transitions").notNull(),
  suppressed: integer("suppressed").notNull(),
  clamped: integer("clamped").notNull(),
  scoredPlus: integer("scored_plus").notNull(),
  scoredMinus: integer("scored_minus").notNull(),
  inconclusive: integer("inconclusive").notNull(),
  pending: integer("pending").notNull(),
  netPoints: integer("net_points").notNull(),
  eventsJson: text("events_json").notNull(),
  pushed: storedBoolean("pushed").notNull().default(false),
  createdAt: epochMillis("created_at").notNull().$defaultFn(() => new Date)
});

// server/src/postgres.ts
var schemaStatements = `CREATE SCHEMA IF NOT EXISTS operator_console;

CREATE TABLE IF NOT EXISTS operator_console.settings (
  id INTEGER PRIMARY KEY,
  grace_seconds INTEGER NOT NULL,
  hold_seconds INTEGER NOT NULL,
  rack_full INTEGER NOT NULL,
  confidence DOUBLE PRECISION NOT NULL,
  pts_plus INTEGER NOT NULL,
  pts_minus INTEGER NOT NULL,
  borrow_window_seconds INTEGER NOT NULL,
  digest_time TEXT NOT NULL,
  digest_email TEXT NOT NULL,
  scoring_mode TEXT NOT NULL,
  updated_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS operator_console.members (
  id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  name TEXT NOT NULL,
  tier TEXT NOT NULL,
  color TEXT NOT NULL,
  pts INTEGER NOT NULL DEFAULT 0,
  returns INTEGER NOT NULL DEFAULT 0,
  missed INTEGER NOT NULL DEFAULT 0,
  recoveries INTEGER NOT NULL DEFAULT 0,
  rate DOUBLE PRECISION NOT NULL DEFAULT 0,
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  member_since TEXT NOT NULL DEFAULT '',
  zone TEXT NOT NULL DEFAULT 'Dumbbell Rack Area',
  face_enrolled INTEGER NOT NULL DEFAULT 1,
  photo_front TEXT NOT NULL DEFAULT '',
  photo_right TEXT NOT NULL DEFAULT '',
  photo_left TEXT NOT NULL DEFAULT '',
  track_across INTEGER NOT NULL DEFAULT 1,
  scoring_enabled INTEGER NOT NULL DEFAULT 1,
  show_on_led INTEGER NOT NULL DEFAULT 1,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS operator_console.events (
  id TEXT PRIMARY KEY,
  time_label TEXT NOT NULL,
  member_name TEXT NOT NULL,
  zone TEXT NOT NULL,
  equip TEXT NOT NULL,
  type TEXT NOT NULL,
  status TEXT NOT NULL,
  pts INTEGER NOT NULL,
  conf DOUBLE PRECISION NOT NULL,
  dur TEXT NOT NULL,
  img TEXT NOT NULL DEFAULT 'rack-closeup',
  clip TEXT NOT NULL DEFAULT '',
  clip_start DOUBLE PRECISION,
  clip_end DOUBLE PRECISION,
  source TEXT NOT NULL DEFAULT 'pipeline',
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS operator_console.daily_logs (
  id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  date_label TEXT NOT NULL,
  events INTEGER NOT NULL,
  plus INTEGER NOT NULL,
  minus INTEGER NOT NULL,
  rate DOUBLE PRECISION NOT NULL,
  status TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS operator_console.eval_runs (
  id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  source_name TEXT NOT NULL,
  video_name TEXT NOT NULL DEFAULT '',
  rack_full INTEGER NOT NULL,
  hold_seconds INTEGER NOT NULL,
  grace_seconds INTEGER NOT NULL,
  sample_count INTEGER NOT NULL,
  duration_sec DOUBLE PRECISION NOT NULL,
  raw_transitions INTEGER NOT NULL,
  held_transitions INTEGER NOT NULL,
  suppressed INTEGER NOT NULL,
  clamped INTEGER NOT NULL,
  scored_plus INTEGER NOT NULL,
  scored_minus INTEGER NOT NULL,
  inconclusive INTEGER NOT NULL,
  pending INTEGER NOT NULL,
  net_points INTEGER NOT NULL,
  events_json TEXT NOT NULL,
  pushed INTEGER NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS operator_console.live_event_batches (
  request_id TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  ids_json TEXT NOT NULL
);

ALTER TABLE operator_console.settings ADD COLUMN IF NOT EXISTS led_show_misses INTEGER NOT NULL DEFAULT 0;
ALTER TABLE operator_console.events ADD COLUMN IF NOT EXISTS verified_member_id INTEGER;
ALTER TABLE operator_console.events ADD COLUMN IF NOT EXISTS suggested_member_id INTEGER;
ALTER TABLE operator_console.events ADD COLUMN IF NOT EXISTS clip TEXT NOT NULL DEFAULT '';
ALTER TABLE operator_console.events ADD COLUMN IF NOT EXISTS clip_start DOUBLE PRECISION;
ALTER TABLE operator_console.events ADD COLUMN IF NOT EXISTS clip_end DOUBLE PRECISION;
ALTER TABLE operator_console.members ADD COLUMN IF NOT EXISTS photo_front TEXT NOT NULL DEFAULT '';
ALTER TABLE operator_console.members ADD COLUMN IF NOT EXISTS photo_right TEXT NOT NULL DEFAULT '';
ALTER TABLE operator_console.members ADD COLUMN IF NOT EXISTS photo_left TEXT NOT NULL DEFAULT '';
ALTER TABLE operator_console.eval_runs ADD COLUMN IF NOT EXISTS run_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS eval_runs_run_key ON operator_console.eval_runs(run_key) WHERE run_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS events_recent ON operator_console.events (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS events_status_recent ON operator_console.events (status, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS events_type_recent ON operator_console.events (type, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS events_verified_member ON operator_console.events (verified_member_id);
CREATE INDEX IF NOT EXISTS events_suggested_member ON operator_console.events (suggested_member_id);
CREATE INDEX IF NOT EXISTS live_batches_payload_hash ON operator_console.live_event_batches (md5(payload));
CREATE INDEX IF NOT EXISTS live_batches_event_ids ON operator_console.live_event_batches USING gin ((ids_json::jsonb));
CREATE TABLE IF NOT EXISTS operator_console.actor_reviews (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pickup_id TEXT NOT NULL REFERENCES operator_console.events(id),
  return_id TEXT NOT NULL REFERENCES operator_console.events(id),
  decision TEXT NOT NULL CHECK (decision IN ('same','different','reset')),
  note TEXT NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS actor_reviews_pair ON operator_console.actor_reviews (pickup_id, return_id, id DESC);
CREATE TABLE IF NOT EXISTS operator_console.portrait_cleanup (
  member_id INTEGER PRIMARY KEY,
  created_at BIGINT NOT NULL
);
`.split(";").map((s) => s.trim()).filter(Boolean);
schemaStatements.push(`DO $$ BEGIN
  IF to_regclass('operator_console.event_id_seq') IS NULL THEN
    CREATE SEQUENCE operator_console.event_id_seq MINVALUE 2482 START 2482;
    PERFORM setval('operator_console.event_id_seq', greatest(2482,
      coalesce((SELECT max(substring(id from 4)::bigint) + 1 FROM operator_console.events
        WHERE id ~ '^EV-[0-9]{1,12}$'), 2482)), false);
  END IF;
END $$`);
for (const column of ["verified_member_id", "suggested_member_id"]) {
  schemaStatements.push(`DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'operator_console.events'::regclass
        AND conname = 'events_${column}_fk') THEN
      UPDATE operator_console.events e SET ${column} = NULL
        WHERE ${column} IS NOT NULL AND NOT EXISTS
          (SELECT 1 FROM operator_console.members m WHERE m.id = e.${column});
      ALTER TABLE operator_console.events ADD CONSTRAINT events_${column}_fk
        FOREIGN KEY (${column}) REFERENCES operator_console.members(id) ON DELETE SET NULL;
    END IF;
  END $$`);
}
async function openConsoleDatabase(url = process.env.DATABASE_URL) {
  if (!url)
    throw new Error("DATABASE_URL is required. Migrate console.db to allrack Postgres before starting the console.");
  if (!/^postgres(?:ql)?:\/\//.test(url))
    throw new Error("DATABASE_URL must be a PostgreSQL connection URL.");
  const client = new SQL3(url);
  try {
    const [existing] = await client`select to_regclass('operator_console.settings') as settings`;
    if (!existing?.settings)
      throw new Error("Console schema is missing. Run scripts/allrack-postgres.py stage before starting the console.");
    await client.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(842018)`;
      for (const statement of schemaStatements)
        await tx.unsafe(statement);
    });
  } catch (error) {
    await client.close();
    throw error;
  }
  return drizzle(client, { schema: exports_schema });
}

// node_modules/zod/v4/core/core.js
var _a;
function $constructor(name, initializer, params) {
  function init(inst, def) {
    if (!inst._zod) {
      Object.defineProperty(inst, "_zod", {
        value: {
          def,
          constr: _,
          traits: new Set
        },
        enumerable: false
      });
    }
    if (inst._zod.traits.has(name)) {
      return;
    }
    inst._zod.traits.add(name);
    initializer(inst, def);
    const proto = _.prototype;
    const keys = Object.keys(proto);
    for (let i = 0;i < keys.length; i++) {
      const k = keys[i];
      if (!(k in inst)) {
        inst[k] = proto[k].bind(inst);
      }
    }
  }
  const Parent = params?.Parent ?? Object;

  class Definition extends Parent {
  }
  Object.defineProperty(Definition, "name", { value: name });
  function _(def) {
    var _a;
    const inst = params?.Parent ? new Definition : this;
    init(inst, def);
    (_a = inst._zod).deferred ?? (_a.deferred = []);
    for (const fn of inst._zod.deferred) {
      fn();
    }
    return inst;
  }
  Object.defineProperty(_, "init", { value: init });
  Object.defineProperty(_, Symbol.hasInstance, {
    value: (inst) => {
      if (params?.Parent && inst instanceof params.Parent)
        return true;
      return inst?._zod?.traits?.has(name);
    }
  });
  Object.defineProperty(_, "name", { value: name });
  return _;
}
var $brand = Symbol("zod_brand");

class $ZodAsyncError extends Error {
  constructor() {
    super(`Encountered Promise during synchronous parse. Use .parseAsync() instead.`);
  }
}

class $ZodEncodeError extends Error {
  constructor(name) {
    super(`Encountered unidirectional transform during encode: ${name}`);
    this.name = "ZodEncodeError";
  }
}
(_a = globalThis).__zod_globalConfig ?? (_a.__zod_globalConfig = {});
var globalConfig = globalThis.__zod_globalConfig;
function config(newConfig) {
  if (newConfig)
    Object.assign(globalConfig, newConfig);
  return globalConfig;
}
// node_modules/zod/v4/core/util.js
function getEnumValues(entries) {
  const numericValues = Object.values(entries).filter((v) => typeof v === "number");
  const values = Object.entries(entries).filter(([k, _]) => numericValues.indexOf(+k) === -1).map(([_, v]) => v);
  return values;
}
function jsonStringifyReplacer(_, value) {
  if (typeof value === "bigint")
    return value.toString();
  return value;
}
function cached(getter) {
  const set = false;
  return {
    get value() {
      if (!set) {
        const value = getter();
        Object.defineProperty(this, "value", { value });
        return value;
      }
      throw new Error("cached value already set");
    }
  };
}
function nullish(input) {
  return input === null || input === undefined;
}
function cleanRegex(source) {
  const start = source.startsWith("^") ? 1 : 0;
  const end = source.endsWith("$") ? source.length - 1 : source.length;
  return source.slice(start, end);
}
function floatSafeRemainder(val, step) {
  const ratio = val / step;
  const roundedRatio = Math.round(ratio);
  const tolerance = Number.EPSILON * Math.max(Math.abs(ratio), 1);
  if (Math.abs(ratio - roundedRatio) < tolerance)
    return 0;
  return ratio - roundedRatio;
}
var EVALUATING = /* @__PURE__ */ Symbol("evaluating");
function defineLazy(object, key, getter) {
  let value = undefined;
  Object.defineProperty(object, key, {
    get() {
      if (value === EVALUATING) {
        return;
      }
      if (value === undefined) {
        value = EVALUATING;
        value = getter();
      }
      return value;
    },
    set(v) {
      Object.defineProperty(object, key, {
        value: v
      });
    },
    configurable: true
  });
}
function assignProp(target, prop, value) {
  Object.defineProperty(target, prop, {
    value,
    writable: true,
    enumerable: true,
    configurable: true
  });
}
function mergeDefs(...defs) {
  const mergedDescriptors = {};
  for (const def of defs) {
    const descriptors = Object.getOwnPropertyDescriptors(def);
    Object.assign(mergedDescriptors, descriptors);
  }
  return Object.defineProperties({}, mergedDescriptors);
}
function esc(str) {
  return JSON.stringify(str);
}
function slugify(input) {
  return input.toLowerCase().trim().replace(/[^\w\s-]/g, "").replace(/[\s_-]+/g, "-").replace(/^-+|-+$/g, "");
}
var captureStackTrace = "captureStackTrace" in Error ? Error.captureStackTrace : (..._args) => {};
function isObject(data) {
  return typeof data === "object" && data !== null && !Array.isArray(data);
}
var allowsEval = /* @__PURE__ */ cached(() => {
  if (globalConfig.jitless) {
    return false;
  }
  if (typeof navigator !== "undefined" && navigator?.userAgent?.includes("Cloudflare")) {
    return false;
  }
  try {
    const F = Function;
    new F("");
    return true;
  } catch (_) {
    return false;
  }
});
function isPlainObject(o) {
  if (isObject(o) === false)
    return false;
  const ctor = o.constructor;
  if (ctor === undefined)
    return true;
  if (typeof ctor !== "function")
    return true;
  const prot = ctor.prototype;
  if (isObject(prot) === false)
    return false;
  if (Object.prototype.hasOwnProperty.call(prot, "isPrototypeOf") === false) {
    return false;
  }
  return true;
}
function shallowClone(o) {
  if (isPlainObject(o))
    return { ...o };
  if (Array.isArray(o))
    return [...o];
  if (o instanceof Map)
    return new Map(o);
  if (o instanceof Set)
    return new Set(o);
  return o;
}
var propertyKeyTypes = /* @__PURE__ */ new Set(["string", "number", "symbol"]);
function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function clone(inst, def, params) {
  const cl = new inst._zod.constr(def ?? inst._zod.def);
  if (!def || params?.parent)
    cl._zod.parent = inst;
  return cl;
}
function normalizeParams(_params) {
  const params = _params;
  if (!params)
    return {};
  if (typeof params === "string")
    return { error: () => params };
  if (params?.message !== undefined) {
    if (params?.error !== undefined)
      throw new Error("Cannot specify both `message` and `error` params");
    params.error = params.message;
  }
  delete params.message;
  if (typeof params.error === "string")
    return { ...params, error: () => params.error };
  return params;
}
function optionalKeys(shape) {
  return Object.keys(shape).filter((k) => {
    return shape[k]._zod.optin === "optional" && shape[k]._zod.optout === "optional";
  });
}
var NUMBER_FORMAT_RANGES = {
  safeint: [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
  int32: [-2147483648, 2147483647],
  uint32: [0, 4294967295],
  float32: [-340282346638528860000000000000000000000, 340282346638528860000000000000000000000],
  float64: [-Number.MAX_VALUE, Number.MAX_VALUE]
};
function pick(schema, mask) {
  const currDef = schema._zod.def;
  const checks = currDef.checks;
  const hasChecks = checks && checks.length > 0;
  if (hasChecks) {
    throw new Error(".pick() cannot be used on object schemas containing refinements");
  }
  const def = mergeDefs(schema._zod.def, {
    get shape() {
      const newShape = {};
      for (const key in mask) {
        if (!(key in currDef.shape)) {
          throw new Error(`Unrecognized key: "${key}"`);
        }
        if (!mask[key])
          continue;
        newShape[key] = currDef.shape[key];
      }
      assignProp(this, "shape", newShape);
      return newShape;
    },
    checks: []
  });
  return clone(schema, def);
}
function omit(schema, mask) {
  const currDef = schema._zod.def;
  const checks = currDef.checks;
  const hasChecks = checks && checks.length > 0;
  if (hasChecks) {
    throw new Error(".omit() cannot be used on object schemas containing refinements");
  }
  const def = mergeDefs(schema._zod.def, {
    get shape() {
      const newShape = { ...schema._zod.def.shape };
      for (const key in mask) {
        if (!(key in currDef.shape)) {
          throw new Error(`Unrecognized key: "${key}"`);
        }
        if (!mask[key])
          continue;
        delete newShape[key];
      }
      assignProp(this, "shape", newShape);
      return newShape;
    },
    checks: []
  });
  return clone(schema, def);
}
function extend(schema, shape) {
  if (!isPlainObject(shape)) {
    throw new Error("Invalid input to extend: expected a plain object");
  }
  const checks = schema._zod.def.checks;
  const hasChecks = checks && checks.length > 0;
  if (hasChecks) {
    const existingShape = schema._zod.def.shape;
    for (const key in shape) {
      if (Object.getOwnPropertyDescriptor(existingShape, key) !== undefined) {
        throw new Error("Cannot overwrite keys on object schemas containing refinements. Use `.safeExtend()` instead.");
      }
    }
  }
  const def = mergeDefs(schema._zod.def, {
    get shape() {
      const _shape = { ...schema._zod.def.shape, ...shape };
      assignProp(this, "shape", _shape);
      return _shape;
    }
  });
  return clone(schema, def);
}
function safeExtend(schema, shape) {
  if (!isPlainObject(shape)) {
    throw new Error("Invalid input to safeExtend: expected a plain object");
  }
  const def = mergeDefs(schema._zod.def, {
    get shape() {
      const _shape = { ...schema._zod.def.shape, ...shape };
      assignProp(this, "shape", _shape);
      return _shape;
    }
  });
  return clone(schema, def);
}
function merge(a, b) {
  if (a._zod.def.checks?.length) {
    throw new Error(".merge() cannot be used on object schemas containing refinements. Use .safeExtend() instead.");
  }
  const def = mergeDefs(a._zod.def, {
    get shape() {
      const _shape = { ...a._zod.def.shape, ...b._zod.def.shape };
      assignProp(this, "shape", _shape);
      return _shape;
    },
    get catchall() {
      return b._zod.def.catchall;
    },
    checks: b._zod.def.checks ?? []
  });
  return clone(a, def);
}
function partial(Class, schema, mask) {
  const currDef = schema._zod.def;
  const checks = currDef.checks;
  const hasChecks = checks && checks.length > 0;
  if (hasChecks) {
    throw new Error(".partial() cannot be used on object schemas containing refinements");
  }
  const def = mergeDefs(schema._zod.def, {
    get shape() {
      const oldShape = schema._zod.def.shape;
      const shape = { ...oldShape };
      if (mask) {
        for (const key in mask) {
          if (!(key in oldShape)) {
            throw new Error(`Unrecognized key: "${key}"`);
          }
          if (!mask[key])
            continue;
          shape[key] = Class ? new Class({
            type: "optional",
            innerType: oldShape[key]
          }) : oldShape[key];
        }
      } else {
        for (const key in oldShape) {
          shape[key] = Class ? new Class({
            type: "optional",
            innerType: oldShape[key]
          }) : oldShape[key];
        }
      }
      assignProp(this, "shape", shape);
      return shape;
    },
    checks: []
  });
  return clone(schema, def);
}
function required(Class, schema, mask) {
  const def = mergeDefs(schema._zod.def, {
    get shape() {
      const oldShape = schema._zod.def.shape;
      const shape = { ...oldShape };
      if (mask) {
        for (const key in mask) {
          if (!(key in shape)) {
            throw new Error(`Unrecognized key: "${key}"`);
          }
          if (!mask[key])
            continue;
          shape[key] = new Class({
            type: "nonoptional",
            innerType: oldShape[key]
          });
        }
      } else {
        for (const key in oldShape) {
          shape[key] = new Class({
            type: "nonoptional",
            innerType: oldShape[key]
          });
        }
      }
      assignProp(this, "shape", shape);
      return shape;
    }
  });
  return clone(schema, def);
}
function aborted(x, startIndex = 0) {
  if (x.aborted === true)
    return true;
  for (let i = startIndex;i < x.issues.length; i++) {
    if (x.issues[i]?.continue !== true) {
      return true;
    }
  }
  return false;
}
function explicitlyAborted(x, startIndex = 0) {
  if (x.aborted === true)
    return true;
  for (let i = startIndex;i < x.issues.length; i++) {
    if (x.issues[i]?.continue === false) {
      return true;
    }
  }
  return false;
}
function prefixIssues(path, issues) {
  return issues.map((iss) => {
    var _a;
    (_a = iss).path ?? (_a.path = []);
    iss.path.unshift(path);
    return iss;
  });
}
function unwrapMessage(message) {
  return typeof message === "string" ? message : message?.message;
}
function finalizeIssue(iss, ctx, config) {
  const message = iss.message ? iss.message : unwrapMessage(iss.inst?._zod.def?.error?.(iss)) ?? unwrapMessage(ctx?.error?.(iss)) ?? unwrapMessage(config.customError?.(iss)) ?? unwrapMessage(config.localeError?.(iss)) ?? "Invalid input";
  const { inst: _inst, continue: _continue, input: _input, ...rest } = iss;
  rest.path ?? (rest.path = []);
  rest.message = message;
  if (ctx?.reportInput) {
    rest.input = _input;
  }
  return rest;
}
function getLengthableOrigin(input) {
  if (Array.isArray(input))
    return "array";
  if (typeof input === "string")
    return "string";
  return "unknown";
}
function issue(...args) {
  const [iss, input, inst] = args;
  if (typeof iss === "string") {
    return {
      message: iss,
      code: "custom",
      input,
      inst
    };
  }
  return { ...iss };
}

// node_modules/zod/v4/core/errors.js
var initializer = (inst, def) => {
  inst.name = "$ZodError";
  Object.defineProperty(inst, "_zod", {
    value: inst._zod,
    enumerable: false
  });
  Object.defineProperty(inst, "issues", {
    value: def,
    enumerable: false
  });
  inst.message = JSON.stringify(def, jsonStringifyReplacer, 2);
  Object.defineProperty(inst, "toString", {
    value: () => inst.message,
    enumerable: false
  });
};
var $ZodError = $constructor("$ZodError", initializer);
var $ZodRealError = $constructor("$ZodError", initializer, { Parent: Error });
function flattenError(error, mapper = (issue) => issue.message) {
  const fieldErrors = {};
  const formErrors = [];
  for (const sub of error.issues) {
    if (sub.path.length > 0) {
      fieldErrors[sub.path[0]] = fieldErrors[sub.path[0]] || [];
      fieldErrors[sub.path[0]].push(mapper(sub));
    } else {
      formErrors.push(mapper(sub));
    }
  }
  return { formErrors, fieldErrors };
}
function formatError(error, mapper = (issue) => issue.message) {
  const fieldErrors = { _errors: [] };
  const processError = (error, path = []) => {
    for (const issue of error.issues) {
      if (issue.code === "invalid_union" && issue.errors.length) {
        issue.errors.map((issues) => processError({ issues }, [...path, ...issue.path]));
      } else if (issue.code === "invalid_key") {
        processError({ issues: issue.issues }, [...path, ...issue.path]);
      } else if (issue.code === "invalid_element") {
        processError({ issues: issue.issues }, [...path, ...issue.path]);
      } else {
        const fullpath = [...path, ...issue.path];
        if (fullpath.length === 0) {
          fieldErrors._errors.push(mapper(issue));
        } else {
          let curr = fieldErrors;
          let i = 0;
          while (i < fullpath.length) {
            const el = fullpath[i];
            const terminal = i === fullpath.length - 1;
            if (!terminal) {
              curr[el] = curr[el] || { _errors: [] };
            } else {
              curr[el] = curr[el] || { _errors: [] };
              curr[el]._errors.push(mapper(issue));
            }
            curr = curr[el];
            i++;
          }
        }
      }
    }
  };
  processError(error);
  return fieldErrors;
}

// node_modules/zod/v4/core/parse.js
var _parse = (_Err) => (schema, value, _ctx, _params) => {
  const ctx = _ctx ? { ..._ctx, async: false } : { async: false };
  const result = schema._zod.run({ value, issues: [] }, ctx);
  if (result instanceof Promise) {
    throw new $ZodAsyncError;
  }
  if (result.issues.length) {
    const e = new (_params?.Err ?? _Err)(result.issues.map((iss) => finalizeIssue(iss, ctx, config())));
    captureStackTrace(e, _params?.callee);
    throw e;
  }
  return result.value;
};
var _parseAsync = (_Err) => async (schema, value, _ctx, params) => {
  const ctx = _ctx ? { ..._ctx, async: true } : { async: true };
  let result = schema._zod.run({ value, issues: [] }, ctx);
  if (result instanceof Promise)
    result = await result;
  if (result.issues.length) {
    const e = new (params?.Err ?? _Err)(result.issues.map((iss) => finalizeIssue(iss, ctx, config())));
    captureStackTrace(e, params?.callee);
    throw e;
  }
  return result.value;
};
var _safeParse = (_Err) => (schema, value, _ctx) => {
  const ctx = _ctx ? { ..._ctx, async: false } : { async: false };
  const result = schema._zod.run({ value, issues: [] }, ctx);
  if (result instanceof Promise) {
    throw new $ZodAsyncError;
  }
  return result.issues.length ? {
    success: false,
    error: new (_Err ?? $ZodError)(result.issues.map((iss) => finalizeIssue(iss, ctx, config())))
  } : { success: true, data: result.value };
};
var safeParse = /* @__PURE__ */ _safeParse($ZodRealError);
var _safeParseAsync = (_Err) => async (schema, value, _ctx) => {
  const ctx = _ctx ? { ..._ctx, async: true } : { async: true };
  let result = schema._zod.run({ value, issues: [] }, ctx);
  if (result instanceof Promise)
    result = await result;
  return result.issues.length ? {
    success: false,
    error: new _Err(result.issues.map((iss) => finalizeIssue(iss, ctx, config())))
  } : { success: true, data: result.value };
};
var safeParseAsync = /* @__PURE__ */ _safeParseAsync($ZodRealError);
var _encode = (_Err) => (schema, value, _ctx) => {
  const ctx = _ctx ? { ..._ctx, direction: "backward" } : { direction: "backward" };
  return _parse(_Err)(schema, value, ctx);
};
var _decode = (_Err) => (schema, value, _ctx) => {
  return _parse(_Err)(schema, value, _ctx);
};
var _encodeAsync = (_Err) => async (schema, value, _ctx) => {
  const ctx = _ctx ? { ..._ctx, direction: "backward" } : { direction: "backward" };
  return _parseAsync(_Err)(schema, value, ctx);
};
var _decodeAsync = (_Err) => async (schema, value, _ctx) => {
  return _parseAsync(_Err)(schema, value, _ctx);
};
var _safeEncode = (_Err) => (schema, value, _ctx) => {
  const ctx = _ctx ? { ..._ctx, direction: "backward" } : { direction: "backward" };
  return _safeParse(_Err)(schema, value, ctx);
};
var _safeDecode = (_Err) => (schema, value, _ctx) => {
  return _safeParse(_Err)(schema, value, _ctx);
};
var _safeEncodeAsync = (_Err) => async (schema, value, _ctx) => {
  const ctx = _ctx ? { ..._ctx, direction: "backward" } : { direction: "backward" };
  return _safeParseAsync(_Err)(schema, value, ctx);
};
var _safeDecodeAsync = (_Err) => async (schema, value, _ctx) => {
  return _safeParseAsync(_Err)(schema, value, _ctx);
};
// node_modules/zod/v4/core/regexes.js
var cuid = /^[cC][0-9a-z]{6,}$/;
var cuid2 = /^[0-9a-z]+$/;
var ulid = /^[0-9A-HJKMNP-TV-Za-hjkmnp-tv-z]{26}$/;
var xid = /^[0-9a-vA-V]{20}$/;
var ksuid = /^[A-Za-z0-9]{27}$/;
var nanoid = /^[a-zA-Z0-9_-]{21}$/;
var duration = /^P(?:(\d+W)|(?!.*W)(?=\d|T\d)(\d+Y)?(\d+M)?(\d+D)?(T(?=\d)(\d+H)?(\d+M)?(\d+([.,]\d+)?S)?)?)$/;
var guid = /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/;
var uuid2 = (version) => {
  if (!version)
    return /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/;
  return new RegExp(`^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-${version}[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12})$`);
};
var email = /^(?!\.)(?!.*\.\.)([A-Za-z0-9_'+\-\.]*)[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$/;
var _emoji = `^(\\p{Extended_Pictographic}|\\p{Emoji_Component})+$`;
function emoji() {
  return new RegExp(_emoji, "u");
}
var ipv4 = /^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])$/;
var ipv6 = /^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:))$/;
var cidrv4 = /^((25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\/([0-9]|[1-2][0-9]|3[0-2])$/;
var cidrv6 = /^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|::|([0-9a-fA-F]{1,4})?::([0-9a-fA-F]{1,4}:?){0,6})\/(12[0-8]|1[01][0-9]|[1-9]?[0-9])$/;
var base64 = /^$|^(?:[0-9a-zA-Z+/]{4})*(?:(?:[0-9a-zA-Z+/]{2}==)|(?:[0-9a-zA-Z+/]{3}=))?$/;
var base64url = /^[A-Za-z0-9_-]*$/;
var httpProtocol = /^https?$/;
var e164 = /^\+[1-9]\d{6,14}$/;
var dateSource = `(?:(?:\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)|(?:02)-(?:0[1-9]|1\\d|2[0-8])))`;
var date2 = /* @__PURE__ */ new RegExp(`^${dateSource}$`);
function timeSource(args) {
  const hhmm = `(?:[01]\\d|2[0-3]):[0-5]\\d`;
  const regex = typeof args.precision === "number" ? args.precision === -1 ? `${hhmm}` : args.precision === 0 ? `${hhmm}:[0-5]\\d` : `${hhmm}:[0-5]\\d\\.\\d{${args.precision}}` : `${hhmm}(?::[0-5]\\d(?:\\.\\d+)?)?`;
  return regex;
}
function time2(args) {
  return new RegExp(`^${timeSource(args)}$`);
}
function datetime(args) {
  const time = timeSource({ precision: args.precision });
  const opts = ["Z"];
  if (args.local)
    opts.push("");
  if (args.offset)
    opts.push(`([+-](?:[01]\\d|2[0-3]):[0-5]\\d)`);
  const timeRegex = `${time}(?:${opts.join("|")})`;
  return new RegExp(`^${dateSource}T(?:${timeRegex})$`);
}
var string = (params) => {
  const regex = params ? `[\\s\\S]{${params?.minimum ?? 0},${params?.maximum ?? ""}}` : `[\\s\\S]*`;
  return new RegExp(`^${regex}$`);
};
var integer2 = /^-?\d+$/;
var number = /^-?\d+(?:\.\d+)?$/;
var boolean2 = /^(?:true|false)$/i;
var lowercase = /^[^A-Z]*$/;
var uppercase = /^[^a-z]*$/;

// node_modules/zod/v4/core/checks.js
var $ZodCheck = /* @__PURE__ */ $constructor("$ZodCheck", (inst, def) => {
  var _a;
  inst._zod ?? (inst._zod = {});
  inst._zod.def = def;
  (_a = inst._zod).onattach ?? (_a.onattach = []);
});
var numericOriginMap = {
  number: "number",
  bigint: "bigint",
  object: "date"
};
var $ZodCheckLessThan = /* @__PURE__ */ $constructor("$ZodCheckLessThan", (inst, def) => {
  $ZodCheck.init(inst, def);
  const origin = numericOriginMap[typeof def.value];
  inst._zod.onattach.push((inst) => {
    const bag = inst._zod.bag;
    const curr = (def.inclusive ? bag.maximum : bag.exclusiveMaximum) ?? Number.POSITIVE_INFINITY;
    if (def.value < curr) {
      if (def.inclusive)
        bag.maximum = def.value;
      else
        bag.exclusiveMaximum = def.value;
    }
  });
  inst._zod.check = (payload) => {
    if (def.inclusive ? payload.value <= def.value : payload.value < def.value) {
      return;
    }
    payload.issues.push({
      origin,
      code: "too_big",
      maximum: typeof def.value === "object" ? def.value.getTime() : def.value,
      input: payload.value,
      inclusive: def.inclusive,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckGreaterThan = /* @__PURE__ */ $constructor("$ZodCheckGreaterThan", (inst, def) => {
  $ZodCheck.init(inst, def);
  const origin = numericOriginMap[typeof def.value];
  inst._zod.onattach.push((inst) => {
    const bag = inst._zod.bag;
    const curr = (def.inclusive ? bag.minimum : bag.exclusiveMinimum) ?? Number.NEGATIVE_INFINITY;
    if (def.value > curr) {
      if (def.inclusive)
        bag.minimum = def.value;
      else
        bag.exclusiveMinimum = def.value;
    }
  });
  inst._zod.check = (payload) => {
    if (def.inclusive ? payload.value >= def.value : payload.value > def.value) {
      return;
    }
    payload.issues.push({
      origin,
      code: "too_small",
      minimum: typeof def.value === "object" ? def.value.getTime() : def.value,
      input: payload.value,
      inclusive: def.inclusive,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckMultipleOf = /* @__PURE__ */ $constructor("$ZodCheckMultipleOf", (inst, def) => {
  $ZodCheck.init(inst, def);
  inst._zod.onattach.push((inst) => {
    var _a;
    (_a = inst._zod.bag).multipleOf ?? (_a.multipleOf = def.value);
  });
  inst._zod.check = (payload) => {
    if (typeof payload.value !== typeof def.value)
      throw new Error("Cannot mix number and bigint in multiple_of check.");
    const isMultiple = typeof payload.value === "bigint" ? payload.value % def.value === BigInt(0) : floatSafeRemainder(payload.value, def.value) === 0;
    if (isMultiple)
      return;
    payload.issues.push({
      origin: typeof payload.value,
      code: "not_multiple_of",
      divisor: def.value,
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckNumberFormat = /* @__PURE__ */ $constructor("$ZodCheckNumberFormat", (inst, def) => {
  $ZodCheck.init(inst, def);
  def.format = def.format || "float64";
  const isInt = def.format?.includes("int");
  const origin = isInt ? "int" : "number";
  const [minimum, maximum] = NUMBER_FORMAT_RANGES[def.format];
  inst._zod.onattach.push((inst) => {
    const bag = inst._zod.bag;
    bag.format = def.format;
    bag.minimum = minimum;
    bag.maximum = maximum;
    if (isInt)
      bag.pattern = integer2;
  });
  inst._zod.check = (payload) => {
    const input = payload.value;
    if (isInt) {
      if (!Number.isInteger(input)) {
        payload.issues.push({
          expected: origin,
          format: def.format,
          code: "invalid_type",
          continue: false,
          input,
          inst
        });
        return;
      }
      if (!Number.isSafeInteger(input)) {
        if (input > 0) {
          payload.issues.push({
            input,
            code: "too_big",
            maximum: Number.MAX_SAFE_INTEGER,
            note: "Integers must be within the safe integer range.",
            inst,
            origin,
            inclusive: true,
            continue: !def.abort
          });
        } else {
          payload.issues.push({
            input,
            code: "too_small",
            minimum: Number.MIN_SAFE_INTEGER,
            note: "Integers must be within the safe integer range.",
            inst,
            origin,
            inclusive: true,
            continue: !def.abort
          });
        }
        return;
      }
    }
    if (input < minimum) {
      payload.issues.push({
        origin: "number",
        input,
        code: "too_small",
        minimum,
        inclusive: true,
        inst,
        continue: !def.abort
      });
    }
    if (input > maximum) {
      payload.issues.push({
        origin: "number",
        input,
        code: "too_big",
        maximum,
        inclusive: true,
        inst,
        continue: !def.abort
      });
    }
  };
});
var $ZodCheckMaxLength = /* @__PURE__ */ $constructor("$ZodCheckMaxLength", (inst, def) => {
  var _a;
  $ZodCheck.init(inst, def);
  (_a = inst._zod.def).when ?? (_a.when = (payload) => {
    const val = payload.value;
    return !nullish(val) && val.length !== undefined;
  });
  inst._zod.onattach.push((inst) => {
    const curr = inst._zod.bag.maximum ?? Number.POSITIVE_INFINITY;
    if (def.maximum < curr)
      inst._zod.bag.maximum = def.maximum;
  });
  inst._zod.check = (payload) => {
    const input = payload.value;
    const length = input.length;
    if (length <= def.maximum)
      return;
    const origin = getLengthableOrigin(input);
    payload.issues.push({
      origin,
      code: "too_big",
      maximum: def.maximum,
      inclusive: true,
      input,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckMinLength = /* @__PURE__ */ $constructor("$ZodCheckMinLength", (inst, def) => {
  var _a;
  $ZodCheck.init(inst, def);
  (_a = inst._zod.def).when ?? (_a.when = (payload) => {
    const val = payload.value;
    return !nullish(val) && val.length !== undefined;
  });
  inst._zod.onattach.push((inst) => {
    const curr = inst._zod.bag.minimum ?? Number.NEGATIVE_INFINITY;
    if (def.minimum > curr)
      inst._zod.bag.minimum = def.minimum;
  });
  inst._zod.check = (payload) => {
    const input = payload.value;
    const length = input.length;
    if (length >= def.minimum)
      return;
    const origin = getLengthableOrigin(input);
    payload.issues.push({
      origin,
      code: "too_small",
      minimum: def.minimum,
      inclusive: true,
      input,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckLengthEquals = /* @__PURE__ */ $constructor("$ZodCheckLengthEquals", (inst, def) => {
  var _a;
  $ZodCheck.init(inst, def);
  (_a = inst._zod.def).when ?? (_a.when = (payload) => {
    const val = payload.value;
    return !nullish(val) && val.length !== undefined;
  });
  inst._zod.onattach.push((inst) => {
    const bag = inst._zod.bag;
    bag.minimum = def.length;
    bag.maximum = def.length;
    bag.length = def.length;
  });
  inst._zod.check = (payload) => {
    const input = payload.value;
    const length = input.length;
    if (length === def.length)
      return;
    const origin = getLengthableOrigin(input);
    const tooBig = length > def.length;
    payload.issues.push({
      origin,
      ...tooBig ? { code: "too_big", maximum: def.length } : { code: "too_small", minimum: def.length },
      inclusive: true,
      exact: true,
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckStringFormat = /* @__PURE__ */ $constructor("$ZodCheckStringFormat", (inst, def) => {
  var _a, _b;
  $ZodCheck.init(inst, def);
  inst._zod.onattach.push((inst) => {
    const bag = inst._zod.bag;
    bag.format = def.format;
    if (def.pattern) {
      bag.patterns ?? (bag.patterns = new Set);
      bag.patterns.add(def.pattern);
    }
  });
  if (def.pattern)
    (_a = inst._zod).check ?? (_a.check = (payload) => {
      def.pattern.lastIndex = 0;
      if (def.pattern.test(payload.value))
        return;
      payload.issues.push({
        origin: "string",
        code: "invalid_format",
        format: def.format,
        input: payload.value,
        ...def.pattern ? { pattern: def.pattern.toString() } : {},
        inst,
        continue: !def.abort
      });
    });
  else
    (_b = inst._zod).check ?? (_b.check = () => {});
});
var $ZodCheckRegex = /* @__PURE__ */ $constructor("$ZodCheckRegex", (inst, def) => {
  $ZodCheckStringFormat.init(inst, def);
  inst._zod.check = (payload) => {
    def.pattern.lastIndex = 0;
    if (def.pattern.test(payload.value))
      return;
    payload.issues.push({
      origin: "string",
      code: "invalid_format",
      format: "regex",
      input: payload.value,
      pattern: def.pattern.toString(),
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckLowerCase = /* @__PURE__ */ $constructor("$ZodCheckLowerCase", (inst, def) => {
  def.pattern ?? (def.pattern = lowercase);
  $ZodCheckStringFormat.init(inst, def);
});
var $ZodCheckUpperCase = /* @__PURE__ */ $constructor("$ZodCheckUpperCase", (inst, def) => {
  def.pattern ?? (def.pattern = uppercase);
  $ZodCheckStringFormat.init(inst, def);
});
var $ZodCheckIncludes = /* @__PURE__ */ $constructor("$ZodCheckIncludes", (inst, def) => {
  $ZodCheck.init(inst, def);
  const escapedRegex = escapeRegex(def.includes);
  const pattern = new RegExp(typeof def.position === "number" ? `^.{${def.position}}${escapedRegex}` : escapedRegex);
  def.pattern = pattern;
  inst._zod.onattach.push((inst) => {
    const bag = inst._zod.bag;
    bag.patterns ?? (bag.patterns = new Set);
    bag.patterns.add(pattern);
  });
  inst._zod.check = (payload) => {
    if (payload.value.includes(def.includes, def.position))
      return;
    payload.issues.push({
      origin: "string",
      code: "invalid_format",
      format: "includes",
      includes: def.includes,
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckStartsWith = /* @__PURE__ */ $constructor("$ZodCheckStartsWith", (inst, def) => {
  $ZodCheck.init(inst, def);
  const pattern = new RegExp(`^${escapeRegex(def.prefix)}.*`);
  def.pattern ?? (def.pattern = pattern);
  inst._zod.onattach.push((inst) => {
    const bag = inst._zod.bag;
    bag.patterns ?? (bag.patterns = new Set);
    bag.patterns.add(pattern);
  });
  inst._zod.check = (payload) => {
    if (payload.value.startsWith(def.prefix))
      return;
    payload.issues.push({
      origin: "string",
      code: "invalid_format",
      format: "starts_with",
      prefix: def.prefix,
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckEndsWith = /* @__PURE__ */ $constructor("$ZodCheckEndsWith", (inst, def) => {
  $ZodCheck.init(inst, def);
  const pattern = new RegExp(`.*${escapeRegex(def.suffix)}$`);
  def.pattern ?? (def.pattern = pattern);
  inst._zod.onattach.push((inst) => {
    const bag = inst._zod.bag;
    bag.patterns ?? (bag.patterns = new Set);
    bag.patterns.add(pattern);
  });
  inst._zod.check = (payload) => {
    if (payload.value.endsWith(def.suffix))
      return;
    payload.issues.push({
      origin: "string",
      code: "invalid_format",
      format: "ends_with",
      suffix: def.suffix,
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckOverwrite = /* @__PURE__ */ $constructor("$ZodCheckOverwrite", (inst, def) => {
  $ZodCheck.init(inst, def);
  inst._zod.check = (payload) => {
    payload.value = def.tx(payload.value);
  };
});

// node_modules/zod/v4/core/doc.js
class Doc {
  constructor(args = []) {
    this.content = [];
    this.indent = 0;
    if (this)
      this.args = args;
  }
  indented(fn) {
    this.indent += 1;
    fn(this);
    this.indent -= 1;
  }
  write(arg) {
    if (typeof arg === "function") {
      arg(this, { execution: "sync" });
      arg(this, { execution: "async" });
      return;
    }
    const content = arg;
    const lines = content.split(`
`).filter((x) => x);
    const minIndent = Math.min(...lines.map((x) => x.length - x.trimStart().length));
    const dedented = lines.map((x) => x.slice(minIndent)).map((x) => " ".repeat(this.indent * 2) + x);
    for (const line of dedented) {
      this.content.push(line);
    }
  }
  compile() {
    const F = Function;
    const args = this?.args;
    const content = this?.content ?? [``];
    const lines = [...content.map((x) => `  ${x}`)];
    return new F(...args, lines.join(`
`));
  }
}

// node_modules/zod/v4/core/versions.js
var version2 = {
  major: 4,
  minor: 4,
  patch: 3
};

// node_modules/zod/v4/core/schemas.js
var $ZodType = /* @__PURE__ */ $constructor("$ZodType", (inst, def) => {
  var _a;
  inst ?? (inst = {});
  inst._zod.def = def;
  inst._zod.bag = inst._zod.bag || {};
  inst._zod.version = version2;
  const checks = [...inst._zod.def.checks ?? []];
  if (inst._zod.traits.has("$ZodCheck")) {
    checks.unshift(inst);
  }
  for (const ch of checks) {
    for (const fn of ch._zod.onattach) {
      fn(inst);
    }
  }
  if (checks.length === 0) {
    (_a = inst._zod).deferred ?? (_a.deferred = []);
    inst._zod.deferred?.push(() => {
      inst._zod.run = inst._zod.parse;
    });
  } else {
    const runChecks = (payload, checks, ctx) => {
      let isAborted = aborted(payload);
      let asyncResult;
      for (const ch of checks) {
        if (ch._zod.def.when) {
          if (explicitlyAborted(payload))
            continue;
          const shouldRun = ch._zod.def.when(payload);
          if (!shouldRun)
            continue;
        } else if (isAborted) {
          continue;
        }
        const currLen = payload.issues.length;
        const _ = ch._zod.check(payload);
        if (_ instanceof Promise && ctx?.async === false) {
          throw new $ZodAsyncError;
        }
        if (asyncResult || _ instanceof Promise) {
          asyncResult = (asyncResult ?? Promise.resolve()).then(async () => {
            await _;
            const nextLen = payload.issues.length;
            if (nextLen === currLen)
              return;
            if (!isAborted)
              isAborted = aborted(payload, currLen);
          });
        } else {
          const nextLen = payload.issues.length;
          if (nextLen === currLen)
            continue;
          if (!isAborted)
            isAborted = aborted(payload, currLen);
        }
      }
      if (asyncResult) {
        return asyncResult.then(() => {
          return payload;
        });
      }
      return payload;
    };
    const handleCanaryResult = (canary, payload, ctx) => {
      if (aborted(canary)) {
        canary.aborted = true;
        return canary;
      }
      const checkResult = runChecks(payload, checks, ctx);
      if (checkResult instanceof Promise) {
        if (ctx.async === false)
          throw new $ZodAsyncError;
        return checkResult.then((checkResult) => inst._zod.parse(checkResult, ctx));
      }
      return inst._zod.parse(checkResult, ctx);
    };
    inst._zod.run = (payload, ctx) => {
      if (ctx.skipChecks) {
        return inst._zod.parse(payload, ctx);
      }
      if (ctx.direction === "backward") {
        const canary = inst._zod.parse({ value: payload.value, issues: [] }, { ...ctx, skipChecks: true });
        if (canary instanceof Promise) {
          return canary.then((canary) => {
            return handleCanaryResult(canary, payload, ctx);
          });
        }
        return handleCanaryResult(canary, payload, ctx);
      }
      const result = inst._zod.parse(payload, ctx);
      if (result instanceof Promise) {
        if (ctx.async === false)
          throw new $ZodAsyncError;
        return result.then((result) => runChecks(result, checks, ctx));
      }
      return runChecks(result, checks, ctx);
    };
  }
  defineLazy(inst, "~standard", () => ({
    validate: (value) => {
      try {
        const r = safeParse(inst, value);
        return r.success ? { value: r.data } : { issues: r.error?.issues };
      } catch (_) {
        return safeParseAsync(inst, value).then((r) => r.success ? { value: r.data } : { issues: r.error?.issues });
      }
    },
    vendor: "zod",
    version: 1
  }));
});
var $ZodString = /* @__PURE__ */ $constructor("$ZodString", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.pattern = [...inst?._zod.bag?.patterns ?? []].pop() ?? string(inst._zod.bag);
  inst._zod.parse = (payload, _) => {
    if (def.coerce)
      try {
        payload.value = String(payload.value);
      } catch (_) {}
    if (typeof payload.value === "string")
      return payload;
    payload.issues.push({
      expected: "string",
      code: "invalid_type",
      input: payload.value,
      inst
    });
    return payload;
  };
});
var $ZodStringFormat = /* @__PURE__ */ $constructor("$ZodStringFormat", (inst, def) => {
  $ZodCheckStringFormat.init(inst, def);
  $ZodString.init(inst, def);
});
var $ZodGUID = /* @__PURE__ */ $constructor("$ZodGUID", (inst, def) => {
  def.pattern ?? (def.pattern = guid);
  $ZodStringFormat.init(inst, def);
});
var $ZodUUID = /* @__PURE__ */ $constructor("$ZodUUID", (inst, def) => {
  if (def.version) {
    const versionMap = {
      v1: 1,
      v2: 2,
      v3: 3,
      v4: 4,
      v5: 5,
      v6: 6,
      v7: 7,
      v8: 8
    };
    const v = versionMap[def.version];
    if (v === undefined)
      throw new Error(`Invalid UUID version: "${def.version}"`);
    def.pattern ?? (def.pattern = uuid2(v));
  } else
    def.pattern ?? (def.pattern = uuid2());
  $ZodStringFormat.init(inst, def);
});
var $ZodEmail = /* @__PURE__ */ $constructor("$ZodEmail", (inst, def) => {
  def.pattern ?? (def.pattern = email);
  $ZodStringFormat.init(inst, def);
});
var $ZodURL = /* @__PURE__ */ $constructor("$ZodURL", (inst, def) => {
  $ZodStringFormat.init(inst, def);
  inst._zod.check = (payload) => {
    try {
      const trimmed = payload.value.trim();
      if (!def.normalize && def.protocol?.source === httpProtocol.source) {
        if (!/^https?:\/\//i.test(trimmed)) {
          payload.issues.push({
            code: "invalid_format",
            format: "url",
            note: "Invalid URL format",
            input: payload.value,
            inst,
            continue: !def.abort
          });
          return;
        }
      }
      const url = new URL(trimmed);
      if (def.hostname) {
        def.hostname.lastIndex = 0;
        if (!def.hostname.test(url.hostname)) {
          payload.issues.push({
            code: "invalid_format",
            format: "url",
            note: "Invalid hostname",
            pattern: def.hostname.source,
            input: payload.value,
            inst,
            continue: !def.abort
          });
        }
      }
      if (def.protocol) {
        def.protocol.lastIndex = 0;
        if (!def.protocol.test(url.protocol.endsWith(":") ? url.protocol.slice(0, -1) : url.protocol)) {
          payload.issues.push({
            code: "invalid_format",
            format: "url",
            note: "Invalid protocol",
            pattern: def.protocol.source,
            input: payload.value,
            inst,
            continue: !def.abort
          });
        }
      }
      if (def.normalize) {
        payload.value = url.href;
      } else {
        payload.value = trimmed;
      }
      return;
    } catch (_) {
      payload.issues.push({
        code: "invalid_format",
        format: "url",
        input: payload.value,
        inst,
        continue: !def.abort
      });
    }
  };
});
var $ZodEmoji = /* @__PURE__ */ $constructor("$ZodEmoji", (inst, def) => {
  def.pattern ?? (def.pattern = emoji());
  $ZodStringFormat.init(inst, def);
});
var $ZodNanoID = /* @__PURE__ */ $constructor("$ZodNanoID", (inst, def) => {
  def.pattern ?? (def.pattern = nanoid);
  $ZodStringFormat.init(inst, def);
});
var $ZodCUID = /* @__PURE__ */ $constructor("$ZodCUID", (inst, def) => {
  def.pattern ?? (def.pattern = cuid);
  $ZodStringFormat.init(inst, def);
});
var $ZodCUID2 = /* @__PURE__ */ $constructor("$ZodCUID2", (inst, def) => {
  def.pattern ?? (def.pattern = cuid2);
  $ZodStringFormat.init(inst, def);
});
var $ZodULID = /* @__PURE__ */ $constructor("$ZodULID", (inst, def) => {
  def.pattern ?? (def.pattern = ulid);
  $ZodStringFormat.init(inst, def);
});
var $ZodXID = /* @__PURE__ */ $constructor("$ZodXID", (inst, def) => {
  def.pattern ?? (def.pattern = xid);
  $ZodStringFormat.init(inst, def);
});
var $ZodKSUID = /* @__PURE__ */ $constructor("$ZodKSUID", (inst, def) => {
  def.pattern ?? (def.pattern = ksuid);
  $ZodStringFormat.init(inst, def);
});
var $ZodISODateTime = /* @__PURE__ */ $constructor("$ZodISODateTime", (inst, def) => {
  def.pattern ?? (def.pattern = datetime(def));
  $ZodStringFormat.init(inst, def);
});
var $ZodISODate = /* @__PURE__ */ $constructor("$ZodISODate", (inst, def) => {
  def.pattern ?? (def.pattern = date2);
  $ZodStringFormat.init(inst, def);
});
var $ZodISOTime = /* @__PURE__ */ $constructor("$ZodISOTime", (inst, def) => {
  def.pattern ?? (def.pattern = time2(def));
  $ZodStringFormat.init(inst, def);
});
var $ZodISODuration = /* @__PURE__ */ $constructor("$ZodISODuration", (inst, def) => {
  def.pattern ?? (def.pattern = duration);
  $ZodStringFormat.init(inst, def);
});
var $ZodIPv4 = /* @__PURE__ */ $constructor("$ZodIPv4", (inst, def) => {
  def.pattern ?? (def.pattern = ipv4);
  $ZodStringFormat.init(inst, def);
  inst._zod.bag.format = `ipv4`;
});
var $ZodIPv6 = /* @__PURE__ */ $constructor("$ZodIPv6", (inst, def) => {
  def.pattern ?? (def.pattern = ipv6);
  $ZodStringFormat.init(inst, def);
  inst._zod.bag.format = `ipv6`;
  inst._zod.check = (payload) => {
    try {
      new URL(`http://[${payload.value}]`);
    } catch {
      payload.issues.push({
        code: "invalid_format",
        format: "ipv6",
        input: payload.value,
        inst,
        continue: !def.abort
      });
    }
  };
});
var $ZodCIDRv4 = /* @__PURE__ */ $constructor("$ZodCIDRv4", (inst, def) => {
  def.pattern ?? (def.pattern = cidrv4);
  $ZodStringFormat.init(inst, def);
});
var $ZodCIDRv6 = /* @__PURE__ */ $constructor("$ZodCIDRv6", (inst, def) => {
  def.pattern ?? (def.pattern = cidrv6);
  $ZodStringFormat.init(inst, def);
  inst._zod.check = (payload) => {
    const parts = payload.value.split("/");
    try {
      if (parts.length !== 2)
        throw new Error;
      const [address, prefix] = parts;
      if (!prefix)
        throw new Error;
      const prefixNum = Number(prefix);
      if (`${prefixNum}` !== prefix)
        throw new Error;
      if (prefixNum < 0 || prefixNum > 128)
        throw new Error;
      new URL(`http://[${address}]`);
    } catch {
      payload.issues.push({
        code: "invalid_format",
        format: "cidrv6",
        input: payload.value,
        inst,
        continue: !def.abort
      });
    }
  };
});
function isValidBase64(data) {
  if (data === "")
    return true;
  if (/\s/.test(data))
    return false;
  if (data.length % 4 !== 0)
    return false;
  try {
    atob(data);
    return true;
  } catch {
    return false;
  }
}
var $ZodBase64 = /* @__PURE__ */ $constructor("$ZodBase64", (inst, def) => {
  def.pattern ?? (def.pattern = base64);
  $ZodStringFormat.init(inst, def);
  inst._zod.bag.contentEncoding = "base64";
  inst._zod.check = (payload) => {
    if (isValidBase64(payload.value))
      return;
    payload.issues.push({
      code: "invalid_format",
      format: "base64",
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
function isValidBase64URL(data) {
  if (!base64url.test(data))
    return false;
  const base64 = data.replace(/[-_]/g, (c) => c === "-" ? "+" : "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  return isValidBase64(padded);
}
var $ZodBase64URL = /* @__PURE__ */ $constructor("$ZodBase64URL", (inst, def) => {
  def.pattern ?? (def.pattern = base64url);
  $ZodStringFormat.init(inst, def);
  inst._zod.bag.contentEncoding = "base64url";
  inst._zod.check = (payload) => {
    if (isValidBase64URL(payload.value))
      return;
    payload.issues.push({
      code: "invalid_format",
      format: "base64url",
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodE164 = /* @__PURE__ */ $constructor("$ZodE164", (inst, def) => {
  def.pattern ?? (def.pattern = e164);
  $ZodStringFormat.init(inst, def);
});
function isValidJWT(token, algorithm = null) {
  try {
    const tokensParts = token.split(".");
    if (tokensParts.length !== 3)
      return false;
    const [header] = tokensParts;
    if (!header)
      return false;
    const parsedHeader = JSON.parse(atob(header));
    if ("typ" in parsedHeader && parsedHeader?.typ !== "JWT")
      return false;
    if (!parsedHeader.alg)
      return false;
    if (algorithm && (!("alg" in parsedHeader) || parsedHeader.alg !== algorithm))
      return false;
    return true;
  } catch {
    return false;
  }
}
var $ZodJWT = /* @__PURE__ */ $constructor("$ZodJWT", (inst, def) => {
  $ZodStringFormat.init(inst, def);
  inst._zod.check = (payload) => {
    if (isValidJWT(payload.value, def.alg))
      return;
    payload.issues.push({
      code: "invalid_format",
      format: "jwt",
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodNumber = /* @__PURE__ */ $constructor("$ZodNumber", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.pattern = inst._zod.bag.pattern ?? number;
  inst._zod.parse = (payload, _ctx) => {
    if (def.coerce)
      try {
        payload.value = Number(payload.value);
      } catch (_) {}
    const input = payload.value;
    if (typeof input === "number" && !Number.isNaN(input) && Number.isFinite(input)) {
      return payload;
    }
    const received = typeof input === "number" ? Number.isNaN(input) ? "NaN" : !Number.isFinite(input) ? "Infinity" : undefined : undefined;
    payload.issues.push({
      expected: "number",
      code: "invalid_type",
      input,
      inst,
      ...received ? { received } : {}
    });
    return payload;
  };
});
var $ZodNumberFormat = /* @__PURE__ */ $constructor("$ZodNumberFormat", (inst, def) => {
  $ZodCheckNumberFormat.init(inst, def);
  $ZodNumber.init(inst, def);
});
var $ZodBoolean = /* @__PURE__ */ $constructor("$ZodBoolean", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.pattern = boolean2;
  inst._zod.parse = (payload, _ctx) => {
    if (def.coerce)
      try {
        payload.value = Boolean(payload.value);
      } catch (_) {}
    const input = payload.value;
    if (typeof input === "boolean")
      return payload;
    payload.issues.push({
      expected: "boolean",
      code: "invalid_type",
      input,
      inst
    });
    return payload;
  };
});
var $ZodUnknown = /* @__PURE__ */ $constructor("$ZodUnknown", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload) => payload;
});
var $ZodNever = /* @__PURE__ */ $constructor("$ZodNever", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, _ctx) => {
    payload.issues.push({
      expected: "never",
      code: "invalid_type",
      input: payload.value,
      inst
    });
    return payload;
  };
});
function handleArrayResult(result, final, index) {
  if (result.issues.length) {
    final.issues.push(...prefixIssues(index, result.issues));
  }
  final.value[index] = result.value;
}
var $ZodArray = /* @__PURE__ */ $constructor("$ZodArray", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, ctx) => {
    const input = payload.value;
    if (!Array.isArray(input)) {
      payload.issues.push({
        expected: "array",
        code: "invalid_type",
        input,
        inst
      });
      return payload;
    }
    payload.value = Array(input.length);
    const proms = [];
    for (let i = 0;i < input.length; i++) {
      const item = input[i];
      const result = def.element._zod.run({
        value: item,
        issues: []
      }, ctx);
      if (result instanceof Promise) {
        proms.push(result.then((result) => handleArrayResult(result, payload, i)));
      } else {
        handleArrayResult(result, payload, i);
      }
    }
    if (proms.length) {
      return Promise.all(proms).then(() => payload);
    }
    return payload;
  };
});
function handlePropertyResult(result, final, key, input, isOptionalIn, isOptionalOut) {
  const isPresent = key in input;
  if (result.issues.length) {
    if (isOptionalIn && isOptionalOut && !isPresent) {
      return;
    }
    final.issues.push(...prefixIssues(key, result.issues));
  }
  if (!isPresent && !isOptionalIn) {
    if (!result.issues.length) {
      final.issues.push({
        code: "invalid_type",
        expected: "nonoptional",
        input: undefined,
        path: [key]
      });
    }
    return;
  }
  if (result.value === undefined) {
    if (isPresent) {
      final.value[key] = undefined;
    }
  } else {
    final.value[key] = result.value;
  }
}
function normalizeDef(def) {
  const keys = Object.keys(def.shape);
  for (const k of keys) {
    if (!def.shape?.[k]?._zod?.traits?.has("$ZodType")) {
      throw new Error(`Invalid element at key "${k}": expected a Zod schema`);
    }
  }
  const okeys = optionalKeys(def.shape);
  return {
    ...def,
    keys,
    keySet: new Set(keys),
    numKeys: keys.length,
    optionalKeys: new Set(okeys)
  };
}
function handleCatchall(proms, input, payload, ctx, def, inst) {
  const unrecognized = [];
  const keySet = def.keySet;
  const _catchall = def.catchall._zod;
  const t = _catchall.def.type;
  const isOptionalIn = _catchall.optin === "optional";
  const isOptionalOut = _catchall.optout === "optional";
  for (const key in input) {
    if (key === "__proto__")
      continue;
    if (keySet.has(key))
      continue;
    if (t === "never") {
      unrecognized.push(key);
      continue;
    }
    const r = _catchall.run({ value: input[key], issues: [] }, ctx);
    if (r instanceof Promise) {
      proms.push(r.then((r) => handlePropertyResult(r, payload, key, input, isOptionalIn, isOptionalOut)));
    } else {
      handlePropertyResult(r, payload, key, input, isOptionalIn, isOptionalOut);
    }
  }
  if (unrecognized.length) {
    payload.issues.push({
      code: "unrecognized_keys",
      keys: unrecognized,
      input,
      inst
    });
  }
  if (!proms.length)
    return payload;
  return Promise.all(proms).then(() => {
    return payload;
  });
}
var $ZodObject = /* @__PURE__ */ $constructor("$ZodObject", (inst, def) => {
  $ZodType.init(inst, def);
  const desc = Object.getOwnPropertyDescriptor(def, "shape");
  if (!desc?.get) {
    const sh = def.shape;
    Object.defineProperty(def, "shape", {
      get: () => {
        const newSh = { ...sh };
        Object.defineProperty(def, "shape", {
          value: newSh
        });
        return newSh;
      }
    });
  }
  const _normalized = cached(() => normalizeDef(def));
  defineLazy(inst._zod, "propValues", () => {
    const shape = def.shape;
    const propValues = {};
    for (const key in shape) {
      const field = shape[key]._zod;
      if (field.values) {
        propValues[key] ?? (propValues[key] = new Set);
        for (const v of field.values)
          propValues[key].add(v);
      }
    }
    return propValues;
  });
  const isObject2 = isObject;
  const catchall = def.catchall;
  let value;
  inst._zod.parse = (payload, ctx) => {
    value ?? (value = _normalized.value);
    const input = payload.value;
    if (!isObject2(input)) {
      payload.issues.push({
        expected: "object",
        code: "invalid_type",
        input,
        inst
      });
      return payload;
    }
    payload.value = {};
    const proms = [];
    const shape = value.shape;
    for (const key of value.keys) {
      const el = shape[key];
      const isOptionalIn = el._zod.optin === "optional";
      const isOptionalOut = el._zod.optout === "optional";
      const r = el._zod.run({ value: input[key], issues: [] }, ctx);
      if (r instanceof Promise) {
        proms.push(r.then((r) => handlePropertyResult(r, payload, key, input, isOptionalIn, isOptionalOut)));
      } else {
        handlePropertyResult(r, payload, key, input, isOptionalIn, isOptionalOut);
      }
    }
    if (!catchall) {
      return proms.length ? Promise.all(proms).then(() => payload) : payload;
    }
    return handleCatchall(proms, input, payload, ctx, _normalized.value, inst);
  };
});
var $ZodObjectJIT = /* @__PURE__ */ $constructor("$ZodObjectJIT", (inst, def) => {
  $ZodObject.init(inst, def);
  const superParse = inst._zod.parse;
  const _normalized = cached(() => normalizeDef(def));
  const generateFastpass = (shape) => {
    const doc = new Doc(["shape", "payload", "ctx"]);
    const normalized = _normalized.value;
    const parseStr = (key) => {
      const k = esc(key);
      return `shape[${k}]._zod.run({ value: input[${k}], issues: [] }, ctx)`;
    };
    doc.write(`const input = payload.value;`);
    const ids = Object.create(null);
    let counter = 0;
    for (const key of normalized.keys) {
      ids[key] = `key_${counter++}`;
    }
    doc.write(`const newResult = {};`);
    for (const key of normalized.keys) {
      const id = ids[key];
      const k = esc(key);
      const schema = shape[key];
      const isOptionalIn = schema?._zod?.optin === "optional";
      const isOptionalOut = schema?._zod?.optout === "optional";
      doc.write(`const ${id} = ${parseStr(key)};`);
      if (isOptionalIn && isOptionalOut) {
        doc.write(`
        if (${id}.issues.length) {
          if (${k} in input) {
            payload.issues = payload.issues.concat(${id}.issues.map(iss => ({
              ...iss,
              path: iss.path ? [${k}, ...iss.path] : [${k}]
            })));
          }
        }
        
        if (${id}.value === undefined) {
          if (${k} in input) {
            newResult[${k}] = undefined;
          }
        } else {
          newResult[${k}] = ${id}.value;
        }
        
      `);
      } else if (!isOptionalIn) {
        doc.write(`
        const ${id}_present = ${k} in input;
        if (${id}.issues.length) {
          payload.issues = payload.issues.concat(${id}.issues.map(iss => ({
            ...iss,
            path: iss.path ? [${k}, ...iss.path] : [${k}]
          })));
        }
        if (!${id}_present && !${id}.issues.length) {
          payload.issues.push({
            code: "invalid_type",
            expected: "nonoptional",
            input: undefined,
            path: [${k}]
          });
        }

        if (${id}_present) {
          if (${id}.value === undefined) {
            newResult[${k}] = undefined;
          } else {
            newResult[${k}] = ${id}.value;
          }
        }

      `);
      } else {
        doc.write(`
        if (${id}.issues.length) {
          payload.issues = payload.issues.concat(${id}.issues.map(iss => ({
            ...iss,
            path: iss.path ? [${k}, ...iss.path] : [${k}]
          })));
        }
        
        if (${id}.value === undefined) {
          if (${k} in input) {
            newResult[${k}] = undefined;
          }
        } else {
          newResult[${k}] = ${id}.value;
        }
        
      `);
      }
    }
    doc.write(`payload.value = newResult;`);
    doc.write(`return payload;`);
    const fn = doc.compile();
    return (payload, ctx) => fn(shape, payload, ctx);
  };
  let fastpass;
  const isObject2 = isObject;
  const jit = !globalConfig.jitless;
  const allowsEval2 = allowsEval;
  const fastEnabled = jit && allowsEval2.value;
  const catchall = def.catchall;
  let value;
  inst._zod.parse = (payload, ctx) => {
    value ?? (value = _normalized.value);
    const input = payload.value;
    if (!isObject2(input)) {
      payload.issues.push({
        expected: "object",
        code: "invalid_type",
        input,
        inst
      });
      return payload;
    }
    if (jit && fastEnabled && ctx?.async === false && ctx.jitless !== true) {
      if (!fastpass)
        fastpass = generateFastpass(def.shape);
      payload = fastpass(payload, ctx);
      if (!catchall)
        return payload;
      return handleCatchall([], input, payload, ctx, value, inst);
    }
    return superParse(payload, ctx);
  };
});
function handleUnionResults(results, final, inst, ctx) {
  for (const result of results) {
    if (result.issues.length === 0) {
      final.value = result.value;
      return final;
    }
  }
  const nonaborted = results.filter((r) => !aborted(r));
  if (nonaborted.length === 1) {
    final.value = nonaborted[0].value;
    return nonaborted[0];
  }
  final.issues.push({
    code: "invalid_union",
    input: final.value,
    inst,
    errors: results.map((result) => result.issues.map((iss) => finalizeIssue(iss, ctx, config())))
  });
  return final;
}
var $ZodUnion = /* @__PURE__ */ $constructor("$ZodUnion", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazy(inst._zod, "optin", () => def.options.some((o) => o._zod.optin === "optional") ? "optional" : undefined);
  defineLazy(inst._zod, "optout", () => def.options.some((o) => o._zod.optout === "optional") ? "optional" : undefined);
  defineLazy(inst._zod, "values", () => {
    if (def.options.every((o) => o._zod.values)) {
      return new Set(def.options.flatMap((option) => Array.from(option._zod.values)));
    }
    return;
  });
  defineLazy(inst._zod, "pattern", () => {
    if (def.options.every((o) => o._zod.pattern)) {
      const patterns = def.options.map((o) => o._zod.pattern);
      return new RegExp(`^(${patterns.map((p) => cleanRegex(p.source)).join("|")})$`);
    }
    return;
  });
  const first = def.options.length === 1 ? def.options[0]._zod.run : null;
  inst._zod.parse = (payload, ctx) => {
    if (first) {
      return first(payload, ctx);
    }
    let async = false;
    const results = [];
    for (const option of def.options) {
      const result = option._zod.run({
        value: payload.value,
        issues: []
      }, ctx);
      if (result instanceof Promise) {
        results.push(result);
        async = true;
      } else {
        if (result.issues.length === 0)
          return result;
        results.push(result);
      }
    }
    if (!async)
      return handleUnionResults(results, payload, inst, ctx);
    return Promise.all(results).then((results) => {
      return handleUnionResults(results, payload, inst, ctx);
    });
  };
});
var $ZodIntersection = /* @__PURE__ */ $constructor("$ZodIntersection", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, ctx) => {
    const input = payload.value;
    const left = def.left._zod.run({ value: input, issues: [] }, ctx);
    const right = def.right._zod.run({ value: input, issues: [] }, ctx);
    const async = left instanceof Promise || right instanceof Promise;
    if (async) {
      return Promise.all([left, right]).then(([left, right]) => {
        return handleIntersectionResults(payload, left, right);
      });
    }
    return handleIntersectionResults(payload, left, right);
  };
});
function mergeValues(a, b) {
  if (a === b) {
    return { valid: true, data: a };
  }
  if (a instanceof Date && b instanceof Date && +a === +b) {
    return { valid: true, data: a };
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const bKeys = Object.keys(b);
    const sharedKeys = Object.keys(a).filter((key) => bKeys.indexOf(key) !== -1);
    const newObj = { ...a, ...b };
    for (const key of sharedKeys) {
      const sharedValue = mergeValues(a[key], b[key]);
      if (!sharedValue.valid) {
        return {
          valid: false,
          mergeErrorPath: [key, ...sharedValue.mergeErrorPath]
        };
      }
      newObj[key] = sharedValue.data;
    }
    return { valid: true, data: newObj };
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) {
      return { valid: false, mergeErrorPath: [] };
    }
    const newArray = [];
    for (let index = 0;index < a.length; index++) {
      const itemA = a[index];
      const itemB = b[index];
      const sharedValue = mergeValues(itemA, itemB);
      if (!sharedValue.valid) {
        return {
          valid: false,
          mergeErrorPath: [index, ...sharedValue.mergeErrorPath]
        };
      }
      newArray.push(sharedValue.data);
    }
    return { valid: true, data: newArray };
  }
  return { valid: false, mergeErrorPath: [] };
}
function handleIntersectionResults(result, left, right) {
  const unrecKeys = new Map;
  let unrecIssue;
  for (const iss of left.issues) {
    if (iss.code === "unrecognized_keys") {
      unrecIssue ?? (unrecIssue = iss);
      for (const k of iss.keys) {
        if (!unrecKeys.has(k))
          unrecKeys.set(k, {});
        unrecKeys.get(k).l = true;
      }
    } else {
      result.issues.push(iss);
    }
  }
  for (const iss of right.issues) {
    if (iss.code === "unrecognized_keys") {
      for (const k of iss.keys) {
        if (!unrecKeys.has(k))
          unrecKeys.set(k, {});
        unrecKeys.get(k).r = true;
      }
    } else {
      result.issues.push(iss);
    }
  }
  const bothKeys = [...unrecKeys].filter(([, f]) => f.l && f.r).map(([k]) => k);
  if (bothKeys.length && unrecIssue) {
    result.issues.push({ ...unrecIssue, keys: bothKeys });
  }
  if (aborted(result))
    return result;
  const merged = mergeValues(left.value, right.value);
  if (!merged.valid) {
    throw new Error(`Unmergable intersection. Error path: ` + `${JSON.stringify(merged.mergeErrorPath)}`);
  }
  result.value = merged.data;
  return result;
}
var $ZodTuple = /* @__PURE__ */ $constructor("$ZodTuple", (inst, def) => {
  $ZodType.init(inst, def);
  const items = def.items;
  inst._zod.parse = (payload, ctx) => {
    const input = payload.value;
    if (!Array.isArray(input)) {
      payload.issues.push({
        input,
        inst,
        expected: "tuple",
        code: "invalid_type"
      });
      return payload;
    }
    payload.value = [];
    const proms = [];
    const optinStart = getTupleOptStart(items, "optin");
    const optoutStart = getTupleOptStart(items, "optout");
    if (!def.rest) {
      if (input.length < optinStart) {
        payload.issues.push({
          code: "too_small",
          minimum: optinStart,
          inclusive: true,
          input,
          inst,
          origin: "array"
        });
        return payload;
      }
      if (input.length > items.length) {
        payload.issues.push({
          code: "too_big",
          maximum: items.length,
          inclusive: true,
          input,
          inst,
          origin: "array"
        });
      }
    }
    const itemResults = new Array(items.length);
    for (let i = 0;i < items.length; i++) {
      const r = items[i]._zod.run({ value: input[i], issues: [] }, ctx);
      if (r instanceof Promise) {
        proms.push(r.then((rr) => {
          itemResults[i] = rr;
        }));
      } else {
        itemResults[i] = r;
      }
    }
    if (def.rest) {
      let i = items.length - 1;
      const rest = input.slice(items.length);
      for (const el of rest) {
        i++;
        const result = def.rest._zod.run({ value: el, issues: [] }, ctx);
        if (result instanceof Promise) {
          proms.push(result.then((r) => handleTupleResult(r, payload, i)));
        } else {
          handleTupleResult(result, payload, i);
        }
      }
    }
    if (proms.length) {
      return Promise.all(proms).then(() => handleTupleResults(itemResults, payload, items, input, optoutStart));
    }
    return handleTupleResults(itemResults, payload, items, input, optoutStart);
  };
});
function getTupleOptStart(items, key) {
  for (let i = items.length - 1;i >= 0; i--) {
    if (items[i]._zod[key] !== "optional")
      return i + 1;
  }
  return 0;
}
function handleTupleResult(result, final, index) {
  if (result.issues.length) {
    final.issues.push(...prefixIssues(index, result.issues));
  }
  final.value[index] = result.value;
}
function handleTupleResults(itemResults, final, items, input, optoutStart) {
  for (let i = 0;i < items.length; i++) {
    const r = itemResults[i];
    const isPresent = i < input.length;
    if (r.issues.length) {
      if (!isPresent && i >= optoutStart) {
        final.value.length = i;
        break;
      }
      final.issues.push(...prefixIssues(i, r.issues));
    }
    final.value[i] = r.value;
  }
  for (let i = final.value.length - 1;i >= input.length; i--) {
    if (items[i]._zod.optout === "optional" && final.value[i] === undefined) {
      final.value.length = i;
    } else {
      break;
    }
  }
  return final;
}
var $ZodRecord = /* @__PURE__ */ $constructor("$ZodRecord", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, ctx) => {
    const input = payload.value;
    if (!isPlainObject(input)) {
      payload.issues.push({
        expected: "record",
        code: "invalid_type",
        input,
        inst
      });
      return payload;
    }
    const proms = [];
    const values = def.keyType._zod.values;
    if (values) {
      payload.value = {};
      const recordKeys = new Set;
      for (const key of values) {
        if (typeof key === "string" || typeof key === "number" || typeof key === "symbol") {
          recordKeys.add(typeof key === "number" ? key.toString() : key);
          const keyResult = def.keyType._zod.run({ value: key, issues: [] }, ctx);
          if (keyResult instanceof Promise) {
            throw new Error("Async schemas not supported in object keys currently");
          }
          if (keyResult.issues.length) {
            payload.issues.push({
              code: "invalid_key",
              origin: "record",
              issues: keyResult.issues.map((iss) => finalizeIssue(iss, ctx, config())),
              input: key,
              path: [key],
              inst
            });
            continue;
          }
          const outKey = keyResult.value;
          const result = def.valueType._zod.run({ value: input[key], issues: [] }, ctx);
          if (result instanceof Promise) {
            proms.push(result.then((result) => {
              if (result.issues.length) {
                payload.issues.push(...prefixIssues(key, result.issues));
              }
              payload.value[outKey] = result.value;
            }));
          } else {
            if (result.issues.length) {
              payload.issues.push(...prefixIssues(key, result.issues));
            }
            payload.value[outKey] = result.value;
          }
        }
      }
      let unrecognized;
      for (const key in input) {
        if (!recordKeys.has(key)) {
          unrecognized = unrecognized ?? [];
          unrecognized.push(key);
        }
      }
      if (unrecognized && unrecognized.length > 0) {
        payload.issues.push({
          code: "unrecognized_keys",
          input,
          inst,
          keys: unrecognized
        });
      }
    } else {
      payload.value = {};
      for (const key of Reflect.ownKeys(input)) {
        if (key === "__proto__")
          continue;
        if (!Object.prototype.propertyIsEnumerable.call(input, key))
          continue;
        let keyResult = def.keyType._zod.run({ value: key, issues: [] }, ctx);
        if (keyResult instanceof Promise) {
          throw new Error("Async schemas not supported in object keys currently");
        }
        const checkNumericKey = typeof key === "string" && number.test(key) && keyResult.issues.length;
        if (checkNumericKey) {
          const retryResult = def.keyType._zod.run({ value: Number(key), issues: [] }, ctx);
          if (retryResult instanceof Promise) {
            throw new Error("Async schemas not supported in object keys currently");
          }
          if (retryResult.issues.length === 0) {
            keyResult = retryResult;
          }
        }
        if (keyResult.issues.length) {
          if (def.mode === "loose") {
            payload.value[key] = input[key];
          } else {
            payload.issues.push({
              code: "invalid_key",
              origin: "record",
              issues: keyResult.issues.map((iss) => finalizeIssue(iss, ctx, config())),
              input: key,
              path: [key],
              inst
            });
          }
          continue;
        }
        const result = def.valueType._zod.run({ value: input[key], issues: [] }, ctx);
        if (result instanceof Promise) {
          proms.push(result.then((result) => {
            if (result.issues.length) {
              payload.issues.push(...prefixIssues(key, result.issues));
            }
            payload.value[keyResult.value] = result.value;
          }));
        } else {
          if (result.issues.length) {
            payload.issues.push(...prefixIssues(key, result.issues));
          }
          payload.value[keyResult.value] = result.value;
        }
      }
    }
    if (proms.length) {
      return Promise.all(proms).then(() => payload);
    }
    return payload;
  };
});
var $ZodEnum = /* @__PURE__ */ $constructor("$ZodEnum", (inst, def) => {
  $ZodType.init(inst, def);
  const values = getEnumValues(def.entries);
  const valuesSet = new Set(values);
  inst._zod.values = valuesSet;
  inst._zod.pattern = new RegExp(`^(${values.filter((k) => propertyKeyTypes.has(typeof k)).map((o) => typeof o === "string" ? escapeRegex(o) : o.toString()).join("|")})$`);
  inst._zod.parse = (payload, _ctx) => {
    const input = payload.value;
    if (valuesSet.has(input)) {
      return payload;
    }
    payload.issues.push({
      code: "invalid_value",
      values,
      input,
      inst
    });
    return payload;
  };
});
var $ZodLiteral = /* @__PURE__ */ $constructor("$ZodLiteral", (inst, def) => {
  $ZodType.init(inst, def);
  if (def.values.length === 0) {
    throw new Error("Cannot create literal schema with no valid values");
  }
  const values = new Set(def.values);
  inst._zod.values = values;
  inst._zod.pattern = new RegExp(`^(${def.values.map((o) => typeof o === "string" ? escapeRegex(o) : o ? escapeRegex(o.toString()) : String(o)).join("|")})$`);
  inst._zod.parse = (payload, _ctx) => {
    const input = payload.value;
    if (values.has(input)) {
      return payload;
    }
    payload.issues.push({
      code: "invalid_value",
      values: def.values,
      input,
      inst
    });
    return payload;
  };
});
var $ZodTransform = /* @__PURE__ */ $constructor("$ZodTransform", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.optin = "optional";
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      throw new $ZodEncodeError(inst.constructor.name);
    }
    const _out = def.transform(payload.value, payload);
    if (ctx.async) {
      const output = _out instanceof Promise ? _out : Promise.resolve(_out);
      return output.then((output) => {
        payload.value = output;
        payload.fallback = true;
        return payload;
      });
    }
    if (_out instanceof Promise) {
      throw new $ZodAsyncError;
    }
    payload.value = _out;
    payload.fallback = true;
    return payload;
  };
});
function handleOptionalResult(result, input) {
  if (input === undefined && (result.issues.length || result.fallback)) {
    return { issues: [], value: undefined };
  }
  return result;
}
var $ZodOptional = /* @__PURE__ */ $constructor("$ZodOptional", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.optin = "optional";
  inst._zod.optout = "optional";
  defineLazy(inst._zod, "values", () => {
    return def.innerType._zod.values ? new Set([...def.innerType._zod.values, undefined]) : undefined;
  });
  defineLazy(inst._zod, "pattern", () => {
    const pattern = def.innerType._zod.pattern;
    return pattern ? new RegExp(`^(${cleanRegex(pattern.source)})?$`) : undefined;
  });
  inst._zod.parse = (payload, ctx) => {
    if (def.innerType._zod.optin === "optional") {
      const input = payload.value;
      const result = def.innerType._zod.run(payload, ctx);
      if (result instanceof Promise)
        return result.then((r) => handleOptionalResult(r, input));
      return handleOptionalResult(result, input);
    }
    if (payload.value === undefined) {
      return payload;
    }
    return def.innerType._zod.run(payload, ctx);
  };
});
var $ZodExactOptional = /* @__PURE__ */ $constructor("$ZodExactOptional", (inst, def) => {
  $ZodOptional.init(inst, def);
  defineLazy(inst._zod, "values", () => def.innerType._zod.values);
  defineLazy(inst._zod, "pattern", () => def.innerType._zod.pattern);
  inst._zod.parse = (payload, ctx) => {
    return def.innerType._zod.run(payload, ctx);
  };
});
var $ZodNullable = /* @__PURE__ */ $constructor("$ZodNullable", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazy(inst._zod, "optin", () => def.innerType._zod.optin);
  defineLazy(inst._zod, "optout", () => def.innerType._zod.optout);
  defineLazy(inst._zod, "pattern", () => {
    const pattern = def.innerType._zod.pattern;
    return pattern ? new RegExp(`^(${cleanRegex(pattern.source)}|null)$`) : undefined;
  });
  defineLazy(inst._zod, "values", () => {
    return def.innerType._zod.values ? new Set([...def.innerType._zod.values, null]) : undefined;
  });
  inst._zod.parse = (payload, ctx) => {
    if (payload.value === null)
      return payload;
    return def.innerType._zod.run(payload, ctx);
  };
});
var $ZodDefault = /* @__PURE__ */ $constructor("$ZodDefault", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.optin = "optional";
  defineLazy(inst._zod, "values", () => def.innerType._zod.values);
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      return def.innerType._zod.run(payload, ctx);
    }
    if (payload.value === undefined) {
      payload.value = def.defaultValue;
      return payload;
    }
    const result = def.innerType._zod.run(payload, ctx);
    if (result instanceof Promise) {
      return result.then((result) => handleDefaultResult(result, def));
    }
    return handleDefaultResult(result, def);
  };
});
function handleDefaultResult(payload, def) {
  if (payload.value === undefined) {
    payload.value = def.defaultValue;
  }
  return payload;
}
var $ZodPrefault = /* @__PURE__ */ $constructor("$ZodPrefault", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.optin = "optional";
  defineLazy(inst._zod, "values", () => def.innerType._zod.values);
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      return def.innerType._zod.run(payload, ctx);
    }
    if (payload.value === undefined) {
      payload.value = def.defaultValue;
    }
    return def.innerType._zod.run(payload, ctx);
  };
});
var $ZodNonOptional = /* @__PURE__ */ $constructor("$ZodNonOptional", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazy(inst._zod, "values", () => {
    const v = def.innerType._zod.values;
    return v ? new Set([...v].filter((x) => x !== undefined)) : undefined;
  });
  inst._zod.parse = (payload, ctx) => {
    const result = def.innerType._zod.run(payload, ctx);
    if (result instanceof Promise) {
      return result.then((result) => handleNonOptionalResult(result, inst));
    }
    return handleNonOptionalResult(result, inst);
  };
});
function handleNonOptionalResult(payload, inst) {
  if (!payload.issues.length && payload.value === undefined) {
    payload.issues.push({
      code: "invalid_type",
      expected: "nonoptional",
      input: payload.value,
      inst
    });
  }
  return payload;
}
var $ZodCatch = /* @__PURE__ */ $constructor("$ZodCatch", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.optin = "optional";
  defineLazy(inst._zod, "optout", () => def.innerType._zod.optout);
  defineLazy(inst._zod, "values", () => def.innerType._zod.values);
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      return def.innerType._zod.run(payload, ctx);
    }
    const result = def.innerType._zod.run(payload, ctx);
    if (result instanceof Promise) {
      return result.then((result) => {
        payload.value = result.value;
        if (result.issues.length) {
          payload.value = def.catchValue({
            ...payload,
            error: {
              issues: result.issues.map((iss) => finalizeIssue(iss, ctx, config()))
            },
            input: payload.value
          });
          payload.issues = [];
          payload.fallback = true;
        }
        return payload;
      });
    }
    payload.value = result.value;
    if (result.issues.length) {
      payload.value = def.catchValue({
        ...payload,
        error: {
          issues: result.issues.map((iss) => finalizeIssue(iss, ctx, config()))
        },
        input: payload.value
      });
      payload.issues = [];
      payload.fallback = true;
    }
    return payload;
  };
});
var $ZodPipe = /* @__PURE__ */ $constructor("$ZodPipe", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazy(inst._zod, "values", () => def.in._zod.values);
  defineLazy(inst._zod, "optin", () => def.in._zod.optin);
  defineLazy(inst._zod, "optout", () => def.out._zod.optout);
  defineLazy(inst._zod, "propValues", () => def.in._zod.propValues);
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      const right = def.out._zod.run(payload, ctx);
      if (right instanceof Promise) {
        return right.then((right) => handlePipeResult(right, def.in, ctx));
      }
      return handlePipeResult(right, def.in, ctx);
    }
    const left = def.in._zod.run(payload, ctx);
    if (left instanceof Promise) {
      return left.then((left) => handlePipeResult(left, def.out, ctx));
    }
    return handlePipeResult(left, def.out, ctx);
  };
});
function handlePipeResult(left, next, ctx) {
  if (left.issues.length) {
    left.aborted = true;
    return left;
  }
  return next._zod.run({ value: left.value, issues: left.issues, fallback: left.fallback }, ctx);
}
var $ZodReadonly = /* @__PURE__ */ $constructor("$ZodReadonly", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazy(inst._zod, "propValues", () => def.innerType._zod.propValues);
  defineLazy(inst._zod, "values", () => def.innerType._zod.values);
  defineLazy(inst._zod, "optin", () => def.innerType?._zod?.optin);
  defineLazy(inst._zod, "optout", () => def.innerType?._zod?.optout);
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      return def.innerType._zod.run(payload, ctx);
    }
    const result = def.innerType._zod.run(payload, ctx);
    if (result instanceof Promise) {
      return result.then(handleReadonlyResult);
    }
    return handleReadonlyResult(result);
  };
});
function handleReadonlyResult(payload) {
  payload.value = Object.freeze(payload.value);
  return payload;
}
var $ZodCustom = /* @__PURE__ */ $constructor("$ZodCustom", (inst, def) => {
  $ZodCheck.init(inst, def);
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, _) => {
    return payload;
  };
  inst._zod.check = (payload) => {
    const input = payload.value;
    const r = def.fn(input);
    if (r instanceof Promise) {
      return r.then((r) => handleRefineResult(r, payload, input, inst));
    }
    handleRefineResult(r, payload, input, inst);
    return;
  };
});
function handleRefineResult(result, payload, input, inst) {
  if (!result) {
    const _iss = {
      code: "custom",
      input,
      inst,
      path: [...inst._zod.def.path ?? []],
      continue: !inst._zod.def.abort
    };
    if (inst._zod.def.params)
      _iss.params = inst._zod.def.params;
    payload.issues.push(issue(_iss));
  }
}
// node_modules/zod/v4/core/registries.js
var _a2;
var $output = Symbol("ZodOutput");
var $input = Symbol("ZodInput");

class $ZodRegistry {
  constructor() {
    this._map = new WeakMap;
    this._idmap = new Map;
  }
  add(schema, ..._meta) {
    const meta = _meta[0];
    this._map.set(schema, meta);
    if (meta && typeof meta === "object" && "id" in meta) {
      this._idmap.set(meta.id, schema);
    }
    return this;
  }
  clear() {
    this._map = new WeakMap;
    this._idmap = new Map;
    return this;
  }
  remove(schema) {
    const meta = this._map.get(schema);
    if (meta && typeof meta === "object" && "id" in meta) {
      this._idmap.delete(meta.id);
    }
    this._map.delete(schema);
    return this;
  }
  get(schema) {
    const p = schema._zod.parent;
    if (p) {
      const pm = { ...this.get(p) ?? {} };
      delete pm.id;
      const f = { ...pm, ...this._map.get(schema) };
      return Object.keys(f).length ? f : undefined;
    }
    return this._map.get(schema);
  }
  has(schema) {
    return this._map.has(schema);
  }
}
function registry() {
  return new $ZodRegistry;
}
(_a2 = globalThis).__zod_globalRegistry ?? (_a2.__zod_globalRegistry = registry());
var globalRegistry = globalThis.__zod_globalRegistry;
// node_modules/zod/v4/core/api.js
function _string(Class, params) {
  return new Class({
    type: "string",
    ...normalizeParams(params)
  });
}
function _email(Class, params) {
  return new Class({
    type: "string",
    format: "email",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _guid(Class, params) {
  return new Class({
    type: "string",
    format: "guid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _uuid(Class, params) {
  return new Class({
    type: "string",
    format: "uuid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _uuidv4(Class, params) {
  return new Class({
    type: "string",
    format: "uuid",
    check: "string_format",
    abort: false,
    version: "v4",
    ...normalizeParams(params)
  });
}
function _uuidv6(Class, params) {
  return new Class({
    type: "string",
    format: "uuid",
    check: "string_format",
    abort: false,
    version: "v6",
    ...normalizeParams(params)
  });
}
function _uuidv7(Class, params) {
  return new Class({
    type: "string",
    format: "uuid",
    check: "string_format",
    abort: false,
    version: "v7",
    ...normalizeParams(params)
  });
}
function _url(Class, params) {
  return new Class({
    type: "string",
    format: "url",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _emoji2(Class, params) {
  return new Class({
    type: "string",
    format: "emoji",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _nanoid(Class, params) {
  return new Class({
    type: "string",
    format: "nanoid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _cuid(Class, params) {
  return new Class({
    type: "string",
    format: "cuid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _cuid2(Class, params) {
  return new Class({
    type: "string",
    format: "cuid2",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _ulid(Class, params) {
  return new Class({
    type: "string",
    format: "ulid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _xid(Class, params) {
  return new Class({
    type: "string",
    format: "xid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _ksuid(Class, params) {
  return new Class({
    type: "string",
    format: "ksuid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _ipv4(Class, params) {
  return new Class({
    type: "string",
    format: "ipv4",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _ipv6(Class, params) {
  return new Class({
    type: "string",
    format: "ipv6",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _cidrv4(Class, params) {
  return new Class({
    type: "string",
    format: "cidrv4",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _cidrv6(Class, params) {
  return new Class({
    type: "string",
    format: "cidrv6",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _base64(Class, params) {
  return new Class({
    type: "string",
    format: "base64",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _base64url(Class, params) {
  return new Class({
    type: "string",
    format: "base64url",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _e164(Class, params) {
  return new Class({
    type: "string",
    format: "e164",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _jwt(Class, params) {
  return new Class({
    type: "string",
    format: "jwt",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _isoDateTime(Class, params) {
  return new Class({
    type: "string",
    format: "datetime",
    check: "string_format",
    offset: false,
    local: false,
    precision: null,
    ...normalizeParams(params)
  });
}
function _isoDate(Class, params) {
  return new Class({
    type: "string",
    format: "date",
    check: "string_format",
    ...normalizeParams(params)
  });
}
function _isoTime(Class, params) {
  return new Class({
    type: "string",
    format: "time",
    check: "string_format",
    precision: null,
    ...normalizeParams(params)
  });
}
function _isoDuration(Class, params) {
  return new Class({
    type: "string",
    format: "duration",
    check: "string_format",
    ...normalizeParams(params)
  });
}
function _number(Class, params) {
  return new Class({
    type: "number",
    checks: [],
    ...normalizeParams(params)
  });
}
function _int(Class, params) {
  return new Class({
    type: "number",
    check: "number_format",
    abort: false,
    format: "safeint",
    ...normalizeParams(params)
  });
}
function _boolean(Class, params) {
  return new Class({
    type: "boolean",
    ...normalizeParams(params)
  });
}
function _unknown(Class) {
  return new Class({
    type: "unknown"
  });
}
function _never(Class, params) {
  return new Class({
    type: "never",
    ...normalizeParams(params)
  });
}
function _lt(value, params) {
  return new $ZodCheckLessThan({
    check: "less_than",
    ...normalizeParams(params),
    value,
    inclusive: false
  });
}
function _lte(value, params) {
  return new $ZodCheckLessThan({
    check: "less_than",
    ...normalizeParams(params),
    value,
    inclusive: true
  });
}
function _gt(value, params) {
  return new $ZodCheckGreaterThan({
    check: "greater_than",
    ...normalizeParams(params),
    value,
    inclusive: false
  });
}
function _gte(value, params) {
  return new $ZodCheckGreaterThan({
    check: "greater_than",
    ...normalizeParams(params),
    value,
    inclusive: true
  });
}
function _multipleOf(value, params) {
  return new $ZodCheckMultipleOf({
    check: "multiple_of",
    ...normalizeParams(params),
    value
  });
}
function _maxLength(maximum, params) {
  const ch = new $ZodCheckMaxLength({
    check: "max_length",
    ...normalizeParams(params),
    maximum
  });
  return ch;
}
function _minLength(minimum, params) {
  return new $ZodCheckMinLength({
    check: "min_length",
    ...normalizeParams(params),
    minimum
  });
}
function _length(length, params) {
  return new $ZodCheckLengthEquals({
    check: "length_equals",
    ...normalizeParams(params),
    length
  });
}
function _regex(pattern, params) {
  return new $ZodCheckRegex({
    check: "string_format",
    format: "regex",
    ...normalizeParams(params),
    pattern
  });
}
function _lowercase(params) {
  return new $ZodCheckLowerCase({
    check: "string_format",
    format: "lowercase",
    ...normalizeParams(params)
  });
}
function _uppercase(params) {
  return new $ZodCheckUpperCase({
    check: "string_format",
    format: "uppercase",
    ...normalizeParams(params)
  });
}
function _includes(includes, params) {
  return new $ZodCheckIncludes({
    check: "string_format",
    format: "includes",
    ...normalizeParams(params),
    includes
  });
}
function _startsWith(prefix, params) {
  return new $ZodCheckStartsWith({
    check: "string_format",
    format: "starts_with",
    ...normalizeParams(params),
    prefix
  });
}
function _endsWith(suffix, params) {
  return new $ZodCheckEndsWith({
    check: "string_format",
    format: "ends_with",
    ...normalizeParams(params),
    suffix
  });
}
function _overwrite(tx) {
  return new $ZodCheckOverwrite({
    check: "overwrite",
    tx
  });
}
function _normalize(form) {
  return _overwrite((input) => input.normalize(form));
}
function _trim() {
  return _overwrite((input) => input.trim());
}
function _toLowerCase() {
  return _overwrite((input) => input.toLowerCase());
}
function _toUpperCase() {
  return _overwrite((input) => input.toUpperCase());
}
function _slugify() {
  return _overwrite((input) => slugify(input));
}
function _array(Class, element, params) {
  return new Class({
    type: "array",
    element,
    ...normalizeParams(params)
  });
}
function _refine(Class, fn, _params) {
  const schema = new Class({
    type: "custom",
    check: "custom",
    fn,
    ...normalizeParams(_params)
  });
  return schema;
}
function _superRefine(fn, params) {
  const ch = _check((payload) => {
    payload.addIssue = (issue2) => {
      if (typeof issue2 === "string") {
        payload.issues.push(issue(issue2, payload.value, ch._zod.def));
      } else {
        const _issue = issue2;
        if (_issue.fatal)
          _issue.continue = false;
        _issue.code ?? (_issue.code = "custom");
        _issue.input ?? (_issue.input = payload.value);
        _issue.inst ?? (_issue.inst = ch);
        _issue.continue ?? (_issue.continue = !ch._zod.def.abort);
        payload.issues.push(issue(_issue));
      }
    };
    return fn(payload.value, payload);
  }, params);
  return ch;
}
function _check(fn, params) {
  const ch = new $ZodCheck({
    check: "custom",
    ...normalizeParams(params)
  });
  ch._zod.check = fn;
  return ch;
}
// node_modules/zod/v4/core/to-json-schema.js
function initializeContext(params) {
  let target = params?.target ?? "draft-2020-12";
  if (target === "draft-4")
    target = "draft-04";
  if (target === "draft-7")
    target = "draft-07";
  return {
    processors: params.processors ?? {},
    metadataRegistry: params?.metadata ?? globalRegistry,
    target,
    unrepresentable: params?.unrepresentable ?? "throw",
    override: params?.override ?? (() => {}),
    io: params?.io ?? "output",
    counter: 0,
    seen: new Map,
    cycles: params?.cycles ?? "ref",
    reused: params?.reused ?? "inline",
    external: params?.external ?? undefined
  };
}
function process2(schema, ctx, _params = { path: [], schemaPath: [] }) {
  var _a;
  const def = schema._zod.def;
  const seen = ctx.seen.get(schema);
  if (seen) {
    seen.count++;
    const isCycle = _params.schemaPath.includes(schema);
    if (isCycle) {
      seen.cycle = _params.path;
    }
    return seen.schema;
  }
  const result = { schema: {}, count: 1, cycle: undefined, path: _params.path };
  ctx.seen.set(schema, result);
  const overrideSchema = schema._zod.toJSONSchema?.();
  if (overrideSchema) {
    result.schema = overrideSchema;
  } else {
    const params = {
      ..._params,
      schemaPath: [..._params.schemaPath, schema],
      path: _params.path
    };
    if (schema._zod.processJSONSchema) {
      schema._zod.processJSONSchema(ctx, result.schema, params);
    } else {
      const _json = result.schema;
      const processor = ctx.processors[def.type];
      if (!processor) {
        throw new Error(`[toJSONSchema]: Non-representable type encountered: ${def.type}`);
      }
      processor(schema, ctx, _json, params);
    }
    const parent = schema._zod.parent;
    if (parent) {
      if (!result.ref)
        result.ref = parent;
      process2(parent, ctx, params);
      ctx.seen.get(parent).isParent = true;
    }
  }
  const meta = ctx.metadataRegistry.get(schema);
  if (meta)
    Object.assign(result.schema, meta);
  if (ctx.io === "input" && isTransforming(schema)) {
    delete result.schema.examples;
    delete result.schema.default;
  }
  if (ctx.io === "input" && "_prefault" in result.schema)
    (_a = result.schema).default ?? (_a.default = result.schema._prefault);
  delete result.schema._prefault;
  const _result = ctx.seen.get(schema);
  return _result.schema;
}
function extractDefs(ctx, schema) {
  const root = ctx.seen.get(schema);
  if (!root)
    throw new Error("Unprocessed schema. This is a bug in Zod.");
  const idToSchema = new Map;
  for (const entry of ctx.seen.entries()) {
    const id = ctx.metadataRegistry.get(entry[0])?.id;
    if (id) {
      const existing = idToSchema.get(id);
      if (existing && existing !== entry[0]) {
        throw new Error(`Duplicate schema id "${id}" detected during JSON Schema conversion. Two different schemas cannot share the same id when converted together.`);
      }
      idToSchema.set(id, entry[0]);
    }
  }
  const makeURI = (entry) => {
    const defsSegment = ctx.target === "draft-2020-12" ? "$defs" : "definitions";
    if (ctx.external) {
      const externalId = ctx.external.registry.get(entry[0])?.id;
      const uriGenerator = ctx.external.uri ?? ((id) => id);
      if (externalId) {
        return { ref: uriGenerator(externalId) };
      }
      const id = entry[1].defId ?? entry[1].schema.id ?? `schema${ctx.counter++}`;
      entry[1].defId = id;
      return { defId: id, ref: `${uriGenerator("__shared")}#/${defsSegment}/${id}` };
    }
    if (entry[1] === root) {
      return { ref: "#" };
    }
    const uriPrefix = `#`;
    const defUriPrefix = `${uriPrefix}/${defsSegment}/`;
    const defId = entry[1].schema.id ?? `__schema${ctx.counter++}`;
    return { defId, ref: defUriPrefix + defId };
  };
  const extractToDef = (entry) => {
    if (entry[1].schema.$ref) {
      return;
    }
    const seen = entry[1];
    const { ref, defId } = makeURI(entry);
    seen.def = { ...seen.schema };
    if (defId)
      seen.defId = defId;
    const schema = seen.schema;
    for (const key in schema) {
      delete schema[key];
    }
    schema.$ref = ref;
  };
  if (ctx.cycles === "throw") {
    for (const entry of ctx.seen.entries()) {
      const seen = entry[1];
      if (seen.cycle) {
        throw new Error("Cycle detected: " + `#/${seen.cycle?.join("/")}/<root>` + '\n\nSet the `cycles` parameter to `"ref"` to resolve cyclical schemas with defs.');
      }
    }
  }
  for (const entry of ctx.seen.entries()) {
    const seen = entry[1];
    if (schema === entry[0]) {
      extractToDef(entry);
      continue;
    }
    if (ctx.external) {
      const ext = ctx.external.registry.get(entry[0])?.id;
      if (schema !== entry[0] && ext) {
        extractToDef(entry);
        continue;
      }
    }
    const id = ctx.metadataRegistry.get(entry[0])?.id;
    if (id) {
      extractToDef(entry);
      continue;
    }
    if (seen.cycle) {
      extractToDef(entry);
      continue;
    }
    if (seen.count > 1) {
      if (ctx.reused === "ref") {
        extractToDef(entry);
        continue;
      }
    }
  }
}
function finalize(ctx, schema) {
  const root = ctx.seen.get(schema);
  if (!root)
    throw new Error("Unprocessed schema. This is a bug in Zod.");
  const flattenRef = (zodSchema) => {
    const seen = ctx.seen.get(zodSchema);
    if (seen.ref === null)
      return;
    const schema = seen.def ?? seen.schema;
    const _cached = { ...schema };
    const ref = seen.ref;
    seen.ref = null;
    if (ref) {
      flattenRef(ref);
      const refSeen = ctx.seen.get(ref);
      const refSchema = refSeen.schema;
      if (refSchema.$ref && (ctx.target === "draft-07" || ctx.target === "draft-04" || ctx.target === "openapi-3.0")) {
        schema.allOf = schema.allOf ?? [];
        schema.allOf.push(refSchema);
      } else {
        Object.assign(schema, refSchema);
      }
      Object.assign(schema, _cached);
      const isParentRef = zodSchema._zod.parent === ref;
      if (isParentRef) {
        for (const key in schema) {
          if (key === "$ref" || key === "allOf")
            continue;
          if (!(key in _cached)) {
            delete schema[key];
          }
        }
      }
      if (refSchema.$ref && refSeen.def) {
        for (const key in schema) {
          if (key === "$ref" || key === "allOf")
            continue;
          if (key in refSeen.def && JSON.stringify(schema[key]) === JSON.stringify(refSeen.def[key])) {
            delete schema[key];
          }
        }
      }
    }
    const parent = zodSchema._zod.parent;
    if (parent && parent !== ref) {
      flattenRef(parent);
      const parentSeen = ctx.seen.get(parent);
      if (parentSeen?.schema.$ref) {
        schema.$ref = parentSeen.schema.$ref;
        if (parentSeen.def) {
          for (const key in schema) {
            if (key === "$ref" || key === "allOf")
              continue;
            if (key in parentSeen.def && JSON.stringify(schema[key]) === JSON.stringify(parentSeen.def[key])) {
              delete schema[key];
            }
          }
        }
      }
    }
    ctx.override({
      zodSchema,
      jsonSchema: schema,
      path: seen.path ?? []
    });
  };
  for (const entry of [...ctx.seen.entries()].reverse()) {
    flattenRef(entry[0]);
  }
  const result = {};
  if (ctx.target === "draft-2020-12") {
    result.$schema = "https://json-schema.org/draft/2020-12/schema";
  } else if (ctx.target === "draft-07") {
    result.$schema = "http://json-schema.org/draft-07/schema#";
  } else if (ctx.target === "draft-04") {
    result.$schema = "http://json-schema.org/draft-04/schema#";
  } else if (ctx.target === "openapi-3.0") {}
  if (ctx.external?.uri) {
    const id = ctx.external.registry.get(schema)?.id;
    if (!id)
      throw new Error("Schema is missing an `id` property");
    result.$id = ctx.external.uri(id);
  }
  Object.assign(result, root.def ?? root.schema);
  const rootMetaId = ctx.metadataRegistry.get(schema)?.id;
  if (rootMetaId !== undefined && result.id === rootMetaId)
    delete result.id;
  const defs = ctx.external?.defs ?? {};
  for (const entry of ctx.seen.entries()) {
    const seen = entry[1];
    if (seen.def && seen.defId) {
      if (seen.def.id === seen.defId)
        delete seen.def.id;
      defs[seen.defId] = seen.def;
    }
  }
  if (ctx.external) {} else {
    if (Object.keys(defs).length > 0) {
      if (ctx.target === "draft-2020-12") {
        result.$defs = defs;
      } else {
        result.definitions = defs;
      }
    }
  }
  try {
    const finalized = JSON.parse(JSON.stringify(result));
    Object.defineProperty(finalized, "~standard", {
      value: {
        ...schema["~standard"],
        jsonSchema: {
          input: createStandardJSONSchemaMethod(schema, "input", ctx.processors),
          output: createStandardJSONSchemaMethod(schema, "output", ctx.processors)
        }
      },
      enumerable: false,
      writable: false
    });
    return finalized;
  } catch (_err) {
    throw new Error("Error converting schema to JSON.");
  }
}
function isTransforming(_schema, _ctx) {
  const ctx = _ctx ?? { seen: new Set };
  if (ctx.seen.has(_schema))
    return false;
  ctx.seen.add(_schema);
  const def = _schema._zod.def;
  if (def.type === "transform")
    return true;
  if (def.type === "array")
    return isTransforming(def.element, ctx);
  if (def.type === "set")
    return isTransforming(def.valueType, ctx);
  if (def.type === "lazy")
    return isTransforming(def.getter(), ctx);
  if (def.type === "promise" || def.type === "optional" || def.type === "nonoptional" || def.type === "nullable" || def.type === "readonly" || def.type === "default" || def.type === "prefault") {
    return isTransforming(def.innerType, ctx);
  }
  if (def.type === "intersection") {
    return isTransforming(def.left, ctx) || isTransforming(def.right, ctx);
  }
  if (def.type === "record" || def.type === "map") {
    return isTransforming(def.keyType, ctx) || isTransforming(def.valueType, ctx);
  }
  if (def.type === "pipe") {
    if (_schema._zod.traits.has("$ZodCodec"))
      return true;
    return isTransforming(def.in, ctx) || isTransforming(def.out, ctx);
  }
  if (def.type === "object") {
    for (const key in def.shape) {
      if (isTransforming(def.shape[key], ctx))
        return true;
    }
    return false;
  }
  if (def.type === "union") {
    for (const option of def.options) {
      if (isTransforming(option, ctx))
        return true;
    }
    return false;
  }
  if (def.type === "tuple") {
    for (const item of def.items) {
      if (isTransforming(item, ctx))
        return true;
    }
    if (def.rest && isTransforming(def.rest, ctx))
      return true;
    return false;
  }
  return false;
}
var createToJSONSchemaMethod = (schema, processors = {}) => (params) => {
  const ctx = initializeContext({ ...params, processors });
  process2(schema, ctx);
  extractDefs(ctx, schema);
  return finalize(ctx, schema);
};
var createStandardJSONSchemaMethod = (schema, io, processors = {}) => (params) => {
  const { libraryOptions, target } = params ?? {};
  const ctx = initializeContext({ ...libraryOptions ?? {}, target, io, processors });
  process2(schema, ctx);
  extractDefs(ctx, schema);
  return finalize(ctx, schema);
};
// node_modules/zod/v4/core/json-schema-processors.js
var formatMap = {
  guid: "uuid",
  url: "uri",
  datetime: "date-time",
  json_string: "json-string",
  regex: ""
};
var stringProcessor = (schema, ctx, _json, _params) => {
  const json = _json;
  json.type = "string";
  const { minimum, maximum, format, patterns, contentEncoding } = schema._zod.bag;
  if (typeof minimum === "number")
    json.minLength = minimum;
  if (typeof maximum === "number")
    json.maxLength = maximum;
  if (format) {
    json.format = formatMap[format] ?? format;
    if (json.format === "")
      delete json.format;
    if (format === "time") {
      delete json.format;
    }
  }
  if (contentEncoding)
    json.contentEncoding = contentEncoding;
  if (patterns && patterns.size > 0) {
    const regexes = [...patterns];
    if (regexes.length === 1)
      json.pattern = regexes[0].source;
    else if (regexes.length > 1) {
      json.allOf = [
        ...regexes.map((regex) => ({
          ...ctx.target === "draft-07" || ctx.target === "draft-04" || ctx.target === "openapi-3.0" ? { type: "string" } : {},
          pattern: regex.source
        }))
      ];
    }
  }
};
var numberProcessor = (schema, ctx, _json, _params) => {
  const json = _json;
  const { minimum, maximum, format, multipleOf, exclusiveMaximum, exclusiveMinimum } = schema._zod.bag;
  if (typeof format === "string" && format.includes("int"))
    json.type = "integer";
  else
    json.type = "number";
  const exMin = typeof exclusiveMinimum === "number" && exclusiveMinimum >= (minimum ?? Number.NEGATIVE_INFINITY);
  const exMax = typeof exclusiveMaximum === "number" && exclusiveMaximum <= (maximum ?? Number.POSITIVE_INFINITY);
  const legacy = ctx.target === "draft-04" || ctx.target === "openapi-3.0";
  if (exMin) {
    if (legacy) {
      json.minimum = exclusiveMinimum;
      json.exclusiveMinimum = true;
    } else {
      json.exclusiveMinimum = exclusiveMinimum;
    }
  } else if (typeof minimum === "number") {
    json.minimum = minimum;
  }
  if (exMax) {
    if (legacy) {
      json.maximum = exclusiveMaximum;
      json.exclusiveMaximum = true;
    } else {
      json.exclusiveMaximum = exclusiveMaximum;
    }
  } else if (typeof maximum === "number") {
    json.maximum = maximum;
  }
  if (typeof multipleOf === "number")
    json.multipleOf = multipleOf;
};
var booleanProcessor = (_schema, _ctx, json, _params) => {
  json.type = "boolean";
};
var neverProcessor = (_schema, _ctx, json, _params) => {
  json.not = {};
};
var unknownProcessor = (_schema, _ctx, _json, _params) => {};
var enumProcessor = (schema, _ctx, json, _params) => {
  const def = schema._zod.def;
  const values = getEnumValues(def.entries);
  if (values.every((v) => typeof v === "number"))
    json.type = "number";
  if (values.every((v) => typeof v === "string"))
    json.type = "string";
  json.enum = values;
};
var literalProcessor = (schema, ctx, json, _params) => {
  const def = schema._zod.def;
  const vals = [];
  for (const val of def.values) {
    if (val === undefined) {
      if (ctx.unrepresentable === "throw") {
        throw new Error("Literal `undefined` cannot be represented in JSON Schema");
      }
    } else if (typeof val === "bigint") {
      if (ctx.unrepresentable === "throw") {
        throw new Error("BigInt literals cannot be represented in JSON Schema");
      } else {
        vals.push(Number(val));
      }
    } else {
      vals.push(val);
    }
  }
  if (vals.length === 0) {} else if (vals.length === 1) {
    const val = vals[0];
    json.type = val === null ? "null" : typeof val;
    if (ctx.target === "draft-04" || ctx.target === "openapi-3.0") {
      json.enum = [val];
    } else {
      json.const = val;
    }
  } else {
    if (vals.every((v) => typeof v === "number"))
      json.type = "number";
    if (vals.every((v) => typeof v === "string"))
      json.type = "string";
    if (vals.every((v) => typeof v === "boolean"))
      json.type = "boolean";
    if (vals.every((v) => v === null))
      json.type = "null";
    json.enum = vals;
  }
};
var customProcessor = (_schema, ctx, _json, _params) => {
  if (ctx.unrepresentable === "throw") {
    throw new Error("Custom types cannot be represented in JSON Schema");
  }
};
var transformProcessor = (_schema, ctx, _json, _params) => {
  if (ctx.unrepresentable === "throw") {
    throw new Error("Transforms cannot be represented in JSON Schema");
  }
};
var arrayProcessor = (schema, ctx, _json, params) => {
  const json = _json;
  const def = schema._zod.def;
  const { minimum, maximum } = schema._zod.bag;
  if (typeof minimum === "number")
    json.minItems = minimum;
  if (typeof maximum === "number")
    json.maxItems = maximum;
  json.type = "array";
  json.items = process2(def.element, ctx, {
    ...params,
    path: [...params.path, "items"]
  });
};
var objectProcessor = (schema, ctx, _json, params) => {
  const json = _json;
  const def = schema._zod.def;
  json.type = "object";
  json.properties = {};
  const shape = def.shape;
  for (const key in shape) {
    json.properties[key] = process2(shape[key], ctx, {
      ...params,
      path: [...params.path, "properties", key]
    });
  }
  const allKeys = new Set(Object.keys(shape));
  const requiredKeys = new Set([...allKeys].filter((key) => {
    const v = def.shape[key]._zod;
    if (ctx.io === "input") {
      return v.optin === undefined;
    } else {
      return v.optout === undefined;
    }
  }));
  if (requiredKeys.size > 0) {
    json.required = Array.from(requiredKeys);
  }
  if (def.catchall?._zod.def.type === "never") {
    json.additionalProperties = false;
  } else if (!def.catchall) {
    if (ctx.io === "output")
      json.additionalProperties = false;
  } else if (def.catchall) {
    json.additionalProperties = process2(def.catchall, ctx, {
      ...params,
      path: [...params.path, "additionalProperties"]
    });
  }
};
var unionProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  const isExclusive = def.inclusive === false;
  const options = def.options.map((x, i) => process2(x, ctx, {
    ...params,
    path: [...params.path, isExclusive ? "oneOf" : "anyOf", i]
  }));
  if (isExclusive) {
    json.oneOf = options;
  } else {
    json.anyOf = options;
  }
};
var intersectionProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  const a = process2(def.left, ctx, {
    ...params,
    path: [...params.path, "allOf", 0]
  });
  const b = process2(def.right, ctx, {
    ...params,
    path: [...params.path, "allOf", 1]
  });
  const isSimpleIntersection = (val) => ("allOf" in val) && Object.keys(val).length === 1;
  const allOf = [
    ...isSimpleIntersection(a) ? a.allOf : [a],
    ...isSimpleIntersection(b) ? b.allOf : [b]
  ];
  json.allOf = allOf;
};
var tupleProcessor = (schema, ctx, _json, params) => {
  const json = _json;
  const def = schema._zod.def;
  json.type = "array";
  const prefixPath = ctx.target === "draft-2020-12" ? "prefixItems" : "items";
  const restPath = ctx.target === "draft-2020-12" ? "items" : ctx.target === "openapi-3.0" ? "items" : "additionalItems";
  const prefixItems = def.items.map((x, i) => process2(x, ctx, {
    ...params,
    path: [...params.path, prefixPath, i]
  }));
  const rest = def.rest ? process2(def.rest, ctx, {
    ...params,
    path: [...params.path, restPath, ...ctx.target === "openapi-3.0" ? [def.items.length] : []]
  }) : null;
  if (ctx.target === "draft-2020-12") {
    json.prefixItems = prefixItems;
    if (rest) {
      json.items = rest;
    }
  } else if (ctx.target === "openapi-3.0") {
    json.items = {
      anyOf: prefixItems
    };
    if (rest) {
      json.items.anyOf.push(rest);
    }
    json.minItems = prefixItems.length;
    if (!rest) {
      json.maxItems = prefixItems.length;
    }
  } else {
    json.items = prefixItems;
    if (rest) {
      json.additionalItems = rest;
    }
  }
  const { minimum, maximum } = schema._zod.bag;
  if (typeof minimum === "number")
    json.minItems = minimum;
  if (typeof maximum === "number")
    json.maxItems = maximum;
};
var recordProcessor = (schema, ctx, _json, params) => {
  const json = _json;
  const def = schema._zod.def;
  json.type = "object";
  const keyType = def.keyType;
  const keyBag = keyType._zod.bag;
  const patterns = keyBag?.patterns;
  if (def.mode === "loose" && patterns && patterns.size > 0) {
    const valueSchema = process2(def.valueType, ctx, {
      ...params,
      path: [...params.path, "patternProperties", "*"]
    });
    json.patternProperties = {};
    for (const pattern of patterns) {
      json.patternProperties[pattern.source] = valueSchema;
    }
  } else {
    if (ctx.target === "draft-07" || ctx.target === "draft-2020-12") {
      json.propertyNames = process2(def.keyType, ctx, {
        ...params,
        path: [...params.path, "propertyNames"]
      });
    }
    json.additionalProperties = process2(def.valueType, ctx, {
      ...params,
      path: [...params.path, "additionalProperties"]
    });
  }
  const keyValues = keyType._zod.values;
  if (keyValues) {
    const validKeyValues = [...keyValues].filter((v) => typeof v === "string" || typeof v === "number");
    if (validKeyValues.length > 0) {
      json.required = validKeyValues;
    }
  }
};
var nullableProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  const inner = process2(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  if (ctx.target === "openapi-3.0") {
    seen.ref = def.innerType;
    json.nullable = true;
  } else {
    json.anyOf = [inner, { type: "null" }];
  }
};
var nonoptionalProcessor = (schema, ctx, _json, params) => {
  const def = schema._zod.def;
  process2(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
};
var defaultProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  process2(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
  json.default = JSON.parse(JSON.stringify(def.defaultValue));
};
var prefaultProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  process2(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
  if (ctx.io === "input")
    json._prefault = JSON.parse(JSON.stringify(def.defaultValue));
};
var catchProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  process2(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
  let catchValue;
  try {
    catchValue = def.catchValue(undefined);
  } catch {
    throw new Error("Dynamic catch values are not supported in JSON Schema");
  }
  json.default = catchValue;
};
var pipeProcessor = (schema, ctx, _json, params) => {
  const def = schema._zod.def;
  const inIsTransform = def.in._zod.traits.has("$ZodTransform");
  const innerType = ctx.io === "input" ? inIsTransform ? def.out : def.in : def.out;
  process2(innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = innerType;
};
var readonlyProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  process2(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
  json.readOnly = true;
};
var optionalProcessor = (schema, ctx, _json, params) => {
  const def = schema._zod.def;
  process2(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
};
// node_modules/zod/v4/classic/iso.js
var ZodISODateTime = /* @__PURE__ */ $constructor("ZodISODateTime", (inst, def) => {
  $ZodISODateTime.init(inst, def);
  ZodStringFormat.init(inst, def);
});
function datetime2(params) {
  return _isoDateTime(ZodISODateTime, params);
}
var ZodISODate = /* @__PURE__ */ $constructor("ZodISODate", (inst, def) => {
  $ZodISODate.init(inst, def);
  ZodStringFormat.init(inst, def);
});
function date3(params) {
  return _isoDate(ZodISODate, params);
}
var ZodISOTime = /* @__PURE__ */ $constructor("ZodISOTime", (inst, def) => {
  $ZodISOTime.init(inst, def);
  ZodStringFormat.init(inst, def);
});
function time3(params) {
  return _isoTime(ZodISOTime, params);
}
var ZodISODuration = /* @__PURE__ */ $constructor("ZodISODuration", (inst, def) => {
  $ZodISODuration.init(inst, def);
  ZodStringFormat.init(inst, def);
});
function duration2(params) {
  return _isoDuration(ZodISODuration, params);
}

// node_modules/zod/v4/classic/errors.js
var initializer2 = (inst, issues) => {
  $ZodError.init(inst, issues);
  inst.name = "ZodError";
  Object.defineProperties(inst, {
    format: {
      value: (mapper) => formatError(inst, mapper)
    },
    flatten: {
      value: (mapper) => flattenError(inst, mapper)
    },
    addIssue: {
      value: (issue) => {
        inst.issues.push(issue);
        inst.message = JSON.stringify(inst.issues, jsonStringifyReplacer, 2);
      }
    },
    addIssues: {
      value: (issues) => {
        inst.issues.push(...issues);
        inst.message = JSON.stringify(inst.issues, jsonStringifyReplacer, 2);
      }
    },
    isEmpty: {
      get() {
        return inst.issues.length === 0;
      }
    }
  });
};
var ZodRealError = /* @__PURE__ */ $constructor("ZodError", initializer2, {
  Parent: Error
});

// node_modules/zod/v4/classic/parse.js
var parse3 = /* @__PURE__ */ _parse(ZodRealError);
var parseAsync2 = /* @__PURE__ */ _parseAsync(ZodRealError);
var safeParse2 = /* @__PURE__ */ _safeParse(ZodRealError);
var safeParseAsync2 = /* @__PURE__ */ _safeParseAsync(ZodRealError);
var encode = /* @__PURE__ */ _encode(ZodRealError);
var decode = /* @__PURE__ */ _decode(ZodRealError);
var encodeAsync = /* @__PURE__ */ _encodeAsync(ZodRealError);
var decodeAsync = /* @__PURE__ */ _decodeAsync(ZodRealError);
var safeEncode = /* @__PURE__ */ _safeEncode(ZodRealError);
var safeDecode = /* @__PURE__ */ _safeDecode(ZodRealError);
var safeEncodeAsync = /* @__PURE__ */ _safeEncodeAsync(ZodRealError);
var safeDecodeAsync = /* @__PURE__ */ _safeDecodeAsync(ZodRealError);

// node_modules/zod/v4/classic/schemas.js
var _installedGroups = /* @__PURE__ */ new WeakMap;
function _installLazyMethods(inst, group, methods) {
  const proto = Object.getPrototypeOf(inst);
  let installed = _installedGroups.get(proto);
  if (!installed) {
    installed = new Set;
    _installedGroups.set(proto, installed);
  }
  if (installed.has(group))
    return;
  installed.add(group);
  for (const key in methods) {
    const fn = methods[key];
    Object.defineProperty(proto, key, {
      configurable: true,
      enumerable: false,
      get() {
        const bound = fn.bind(this);
        Object.defineProperty(this, key, {
          configurable: true,
          writable: true,
          enumerable: true,
          value: bound
        });
        return bound;
      },
      set(v) {
        Object.defineProperty(this, key, {
          configurable: true,
          writable: true,
          enumerable: true,
          value: v
        });
      }
    });
  }
}
var ZodType = /* @__PURE__ */ $constructor("ZodType", (inst, def) => {
  $ZodType.init(inst, def);
  Object.assign(inst["~standard"], {
    jsonSchema: {
      input: createStandardJSONSchemaMethod(inst, "input"),
      output: createStandardJSONSchemaMethod(inst, "output")
    }
  });
  inst.toJSONSchema = createToJSONSchemaMethod(inst, {});
  inst.def = def;
  inst.type = def.type;
  Object.defineProperty(inst, "_def", { value: def });
  inst.parse = (data, params) => parse3(inst, data, params, { callee: inst.parse });
  inst.safeParse = (data, params) => safeParse2(inst, data, params);
  inst.parseAsync = async (data, params) => parseAsync2(inst, data, params, { callee: inst.parseAsync });
  inst.safeParseAsync = async (data, params) => safeParseAsync2(inst, data, params);
  inst.spa = inst.safeParseAsync;
  inst.encode = (data, params) => encode(inst, data, params);
  inst.decode = (data, params) => decode(inst, data, params);
  inst.encodeAsync = async (data, params) => encodeAsync(inst, data, params);
  inst.decodeAsync = async (data, params) => decodeAsync(inst, data, params);
  inst.safeEncode = (data, params) => safeEncode(inst, data, params);
  inst.safeDecode = (data, params) => safeDecode(inst, data, params);
  inst.safeEncodeAsync = async (data, params) => safeEncodeAsync(inst, data, params);
  inst.safeDecodeAsync = async (data, params) => safeDecodeAsync(inst, data, params);
  _installLazyMethods(inst, "ZodType", {
    check(...chks) {
      const def = this.def;
      return this.clone(mergeDefs(def, {
        checks: [
          ...def.checks ?? [],
          ...chks.map((ch) => typeof ch === "function" ? { _zod: { check: ch, def: { check: "custom" }, onattach: [] } } : ch)
        ]
      }), { parent: true });
    },
    with(...chks) {
      return this.check(...chks);
    },
    clone(def, params) {
      return clone(this, def, params);
    },
    brand() {
      return this;
    },
    register(reg, meta) {
      reg.add(this, meta);
      return this;
    },
    refine(check, params) {
      return this.check(refine(check, params));
    },
    superRefine(refinement, params) {
      return this.check(superRefine(refinement, params));
    },
    overwrite(fn) {
      return this.check(_overwrite(fn));
    },
    optional() {
      return optional(this);
    },
    exactOptional() {
      return exactOptional(this);
    },
    nullable() {
      return nullable(this);
    },
    nullish() {
      return optional(nullable(this));
    },
    nonoptional(params) {
      return nonoptional(this, params);
    },
    array() {
      return array(this);
    },
    or(arg) {
      return union2([this, arg]);
    },
    and(arg) {
      return intersection(this, arg);
    },
    transform(tx) {
      return pipe(this, transform(tx));
    },
    default(d) {
      return _default(this, d);
    },
    prefault(d) {
      return prefault(this, d);
    },
    catch(params) {
      return _catch(this, params);
    },
    pipe(target) {
      return pipe(this, target);
    },
    readonly() {
      return readonly(this);
    },
    describe(description) {
      const cl = this.clone();
      globalRegistry.add(cl, { description });
      return cl;
    },
    meta(...args) {
      if (args.length === 0)
        return globalRegistry.get(this);
      const cl = this.clone();
      globalRegistry.add(cl, args[0]);
      return cl;
    },
    isOptional() {
      return this.safeParse(undefined).success;
    },
    isNullable() {
      return this.safeParse(null).success;
    },
    apply(fn) {
      return fn(this);
    }
  });
  Object.defineProperty(inst, "description", {
    get() {
      return globalRegistry.get(inst)?.description;
    },
    configurable: true
  });
  return inst;
});
var _ZodString = /* @__PURE__ */ $constructor("_ZodString", (inst, def) => {
  $ZodString.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => stringProcessor(inst, ctx, json, params);
  const bag = inst._zod.bag;
  inst.format = bag.format ?? null;
  inst.minLength = bag.minimum ?? null;
  inst.maxLength = bag.maximum ?? null;
  _installLazyMethods(inst, "_ZodString", {
    regex(...args) {
      return this.check(_regex(...args));
    },
    includes(...args) {
      return this.check(_includes(...args));
    },
    startsWith(...args) {
      return this.check(_startsWith(...args));
    },
    endsWith(...args) {
      return this.check(_endsWith(...args));
    },
    min(...args) {
      return this.check(_minLength(...args));
    },
    max(...args) {
      return this.check(_maxLength(...args));
    },
    length(...args) {
      return this.check(_length(...args));
    },
    nonempty(...args) {
      return this.check(_minLength(1, ...args));
    },
    lowercase(params) {
      return this.check(_lowercase(params));
    },
    uppercase(params) {
      return this.check(_uppercase(params));
    },
    trim() {
      return this.check(_trim());
    },
    normalize(...args) {
      return this.check(_normalize(...args));
    },
    toLowerCase() {
      return this.check(_toLowerCase());
    },
    toUpperCase() {
      return this.check(_toUpperCase());
    },
    slugify() {
      return this.check(_slugify());
    }
  });
});
var ZodString = /* @__PURE__ */ $constructor("ZodString", (inst, def) => {
  $ZodString.init(inst, def);
  _ZodString.init(inst, def);
  inst.email = (params) => inst.check(_email(ZodEmail, params));
  inst.url = (params) => inst.check(_url(ZodURL, params));
  inst.jwt = (params) => inst.check(_jwt(ZodJWT, params));
  inst.emoji = (params) => inst.check(_emoji2(ZodEmoji, params));
  inst.guid = (params) => inst.check(_guid(ZodGUID, params));
  inst.uuid = (params) => inst.check(_uuid(ZodUUID, params));
  inst.uuidv4 = (params) => inst.check(_uuidv4(ZodUUID, params));
  inst.uuidv6 = (params) => inst.check(_uuidv6(ZodUUID, params));
  inst.uuidv7 = (params) => inst.check(_uuidv7(ZodUUID, params));
  inst.nanoid = (params) => inst.check(_nanoid(ZodNanoID, params));
  inst.guid = (params) => inst.check(_guid(ZodGUID, params));
  inst.cuid = (params) => inst.check(_cuid(ZodCUID, params));
  inst.cuid2 = (params) => inst.check(_cuid2(ZodCUID2, params));
  inst.ulid = (params) => inst.check(_ulid(ZodULID, params));
  inst.base64 = (params) => inst.check(_base64(ZodBase64, params));
  inst.base64url = (params) => inst.check(_base64url(ZodBase64URL, params));
  inst.xid = (params) => inst.check(_xid(ZodXID, params));
  inst.ksuid = (params) => inst.check(_ksuid(ZodKSUID, params));
  inst.ipv4 = (params) => inst.check(_ipv4(ZodIPv4, params));
  inst.ipv6 = (params) => inst.check(_ipv6(ZodIPv6, params));
  inst.cidrv4 = (params) => inst.check(_cidrv4(ZodCIDRv4, params));
  inst.cidrv6 = (params) => inst.check(_cidrv6(ZodCIDRv6, params));
  inst.e164 = (params) => inst.check(_e164(ZodE164, params));
  inst.datetime = (params) => inst.check(datetime2(params));
  inst.date = (params) => inst.check(date3(params));
  inst.time = (params) => inst.check(time3(params));
  inst.duration = (params) => inst.check(duration2(params));
});
function string2(params) {
  return _string(ZodString, params);
}
var ZodStringFormat = /* @__PURE__ */ $constructor("ZodStringFormat", (inst, def) => {
  $ZodStringFormat.init(inst, def);
  _ZodString.init(inst, def);
});
var ZodEmail = /* @__PURE__ */ $constructor("ZodEmail", (inst, def) => {
  $ZodEmail.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodGUID = /* @__PURE__ */ $constructor("ZodGUID", (inst, def) => {
  $ZodGUID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodUUID = /* @__PURE__ */ $constructor("ZodUUID", (inst, def) => {
  $ZodUUID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodURL = /* @__PURE__ */ $constructor("ZodURL", (inst, def) => {
  $ZodURL.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodEmoji = /* @__PURE__ */ $constructor("ZodEmoji", (inst, def) => {
  $ZodEmoji.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodNanoID = /* @__PURE__ */ $constructor("ZodNanoID", (inst, def) => {
  $ZodNanoID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodCUID = /* @__PURE__ */ $constructor("ZodCUID", (inst, def) => {
  $ZodCUID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodCUID2 = /* @__PURE__ */ $constructor("ZodCUID2", (inst, def) => {
  $ZodCUID2.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodULID = /* @__PURE__ */ $constructor("ZodULID", (inst, def) => {
  $ZodULID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodXID = /* @__PURE__ */ $constructor("ZodXID", (inst, def) => {
  $ZodXID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodKSUID = /* @__PURE__ */ $constructor("ZodKSUID", (inst, def) => {
  $ZodKSUID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodIPv4 = /* @__PURE__ */ $constructor("ZodIPv4", (inst, def) => {
  $ZodIPv4.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodIPv6 = /* @__PURE__ */ $constructor("ZodIPv6", (inst, def) => {
  $ZodIPv6.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodCIDRv4 = /* @__PURE__ */ $constructor("ZodCIDRv4", (inst, def) => {
  $ZodCIDRv4.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodCIDRv6 = /* @__PURE__ */ $constructor("ZodCIDRv6", (inst, def) => {
  $ZodCIDRv6.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodBase64 = /* @__PURE__ */ $constructor("ZodBase64", (inst, def) => {
  $ZodBase64.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodBase64URL = /* @__PURE__ */ $constructor("ZodBase64URL", (inst, def) => {
  $ZodBase64URL.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodE164 = /* @__PURE__ */ $constructor("ZodE164", (inst, def) => {
  $ZodE164.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodJWT = /* @__PURE__ */ $constructor("ZodJWT", (inst, def) => {
  $ZodJWT.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodNumber = /* @__PURE__ */ $constructor("ZodNumber", (inst, def) => {
  $ZodNumber.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => numberProcessor(inst, ctx, json, params);
  _installLazyMethods(inst, "ZodNumber", {
    gt(value, params) {
      return this.check(_gt(value, params));
    },
    gte(value, params) {
      return this.check(_gte(value, params));
    },
    min(value, params) {
      return this.check(_gte(value, params));
    },
    lt(value, params) {
      return this.check(_lt(value, params));
    },
    lte(value, params) {
      return this.check(_lte(value, params));
    },
    max(value, params) {
      return this.check(_lte(value, params));
    },
    int(params) {
      return this.check(int(params));
    },
    safe(params) {
      return this.check(int(params));
    },
    positive(params) {
      return this.check(_gt(0, params));
    },
    nonnegative(params) {
      return this.check(_gte(0, params));
    },
    negative(params) {
      return this.check(_lt(0, params));
    },
    nonpositive(params) {
      return this.check(_lte(0, params));
    },
    multipleOf(value, params) {
      return this.check(_multipleOf(value, params));
    },
    step(value, params) {
      return this.check(_multipleOf(value, params));
    },
    finite() {
      return this;
    }
  });
  const bag = inst._zod.bag;
  inst.minValue = Math.max(bag.minimum ?? Number.NEGATIVE_INFINITY, bag.exclusiveMinimum ?? Number.NEGATIVE_INFINITY) ?? null;
  inst.maxValue = Math.min(bag.maximum ?? Number.POSITIVE_INFINITY, bag.exclusiveMaximum ?? Number.POSITIVE_INFINITY) ?? null;
  inst.isInt = (bag.format ?? "").includes("int") || Number.isSafeInteger(bag.multipleOf ?? 0.5);
  inst.isFinite = true;
  inst.format = bag.format ?? null;
});
function number2(params) {
  return _number(ZodNumber, params);
}
var ZodNumberFormat = /* @__PURE__ */ $constructor("ZodNumberFormat", (inst, def) => {
  $ZodNumberFormat.init(inst, def);
  ZodNumber.init(inst, def);
});
function int(params) {
  return _int(ZodNumberFormat, params);
}
var ZodBoolean = /* @__PURE__ */ $constructor("ZodBoolean", (inst, def) => {
  $ZodBoolean.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => booleanProcessor(inst, ctx, json, params);
});
function boolean3(params) {
  return _boolean(ZodBoolean, params);
}
var ZodUnknown = /* @__PURE__ */ $constructor("ZodUnknown", (inst, def) => {
  $ZodUnknown.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => unknownProcessor(inst, ctx, json, params);
});
function unknown() {
  return _unknown(ZodUnknown);
}
var ZodNever = /* @__PURE__ */ $constructor("ZodNever", (inst, def) => {
  $ZodNever.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => neverProcessor(inst, ctx, json, params);
});
function never(params) {
  return _never(ZodNever, params);
}
var ZodArray = /* @__PURE__ */ $constructor("ZodArray", (inst, def) => {
  $ZodArray.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => arrayProcessor(inst, ctx, json, params);
  inst.element = def.element;
  _installLazyMethods(inst, "ZodArray", {
    min(n, params) {
      return this.check(_minLength(n, params));
    },
    nonempty(params) {
      return this.check(_minLength(1, params));
    },
    max(n, params) {
      return this.check(_maxLength(n, params));
    },
    length(n, params) {
      return this.check(_length(n, params));
    },
    unwrap() {
      return this.element;
    }
  });
});
function array(element, params) {
  return _array(ZodArray, element, params);
}
var ZodObject = /* @__PURE__ */ $constructor("ZodObject", (inst, def) => {
  $ZodObjectJIT.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => objectProcessor(inst, ctx, json, params);
  defineLazy(inst, "shape", () => {
    return def.shape;
  });
  _installLazyMethods(inst, "ZodObject", {
    keyof() {
      return _enum(Object.keys(this._zod.def.shape));
    },
    catchall(catchall) {
      return this.clone({ ...this._zod.def, catchall });
    },
    passthrough() {
      return this.clone({ ...this._zod.def, catchall: unknown() });
    },
    loose() {
      return this.clone({ ...this._zod.def, catchall: unknown() });
    },
    strict() {
      return this.clone({ ...this._zod.def, catchall: never() });
    },
    strip() {
      return this.clone({ ...this._zod.def, catchall: undefined });
    },
    extend(incoming) {
      return extend(this, incoming);
    },
    safeExtend(incoming) {
      return safeExtend(this, incoming);
    },
    merge(other) {
      return merge(this, other);
    },
    pick(mask) {
      return pick(this, mask);
    },
    omit(mask) {
      return omit(this, mask);
    },
    partial(...args) {
      return partial(ZodOptional, this, args[0]);
    },
    required(...args) {
      return required(ZodNonOptional, this, args[0]);
    }
  });
});
function object(shape, params) {
  const def = {
    type: "object",
    shape: shape ?? {},
    ...normalizeParams(params)
  };
  return new ZodObject(def);
}
var ZodUnion = /* @__PURE__ */ $constructor("ZodUnion", (inst, def) => {
  $ZodUnion.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => unionProcessor(inst, ctx, json, params);
  inst.options = def.options;
});
function union2(options, params) {
  return new ZodUnion({
    type: "union",
    options,
    ...normalizeParams(params)
  });
}
var ZodIntersection = /* @__PURE__ */ $constructor("ZodIntersection", (inst, def) => {
  $ZodIntersection.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => intersectionProcessor(inst, ctx, json, params);
});
function intersection(left, right) {
  return new ZodIntersection({
    type: "intersection",
    left,
    right
  });
}
var ZodTuple = /* @__PURE__ */ $constructor("ZodTuple", (inst, def) => {
  $ZodTuple.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => tupleProcessor(inst, ctx, json, params);
  inst.rest = (rest) => inst.clone({
    ...inst._zod.def,
    rest
  });
});
function tuple(items, _paramsOrRest, _params) {
  const hasRest = _paramsOrRest instanceof $ZodType;
  const params = hasRest ? _params : _paramsOrRest;
  const rest = hasRest ? _paramsOrRest : null;
  return new ZodTuple({
    type: "tuple",
    items,
    rest,
    ...normalizeParams(params)
  });
}
var ZodRecord = /* @__PURE__ */ $constructor("ZodRecord", (inst, def) => {
  $ZodRecord.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => recordProcessor(inst, ctx, json, params);
  inst.keyType = def.keyType;
  inst.valueType = def.valueType;
});
function record(keyType, valueType, params) {
  if (!valueType || !valueType._zod) {
    return new ZodRecord({
      type: "record",
      keyType: string2(),
      valueType: keyType,
      ...normalizeParams(valueType)
    });
  }
  return new ZodRecord({
    type: "record",
    keyType,
    valueType,
    ...normalizeParams(params)
  });
}
var ZodEnum = /* @__PURE__ */ $constructor("ZodEnum", (inst, def) => {
  $ZodEnum.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => enumProcessor(inst, ctx, json, params);
  inst.enum = def.entries;
  inst.options = Object.values(def.entries);
  const keys = new Set(Object.keys(def.entries));
  inst.extract = (values, params) => {
    const newEntries = {};
    for (const value of values) {
      if (keys.has(value)) {
        newEntries[value] = def.entries[value];
      } else
        throw new Error(`Key ${value} not found in enum`);
    }
    return new ZodEnum({
      ...def,
      checks: [],
      ...normalizeParams(params),
      entries: newEntries
    });
  };
  inst.exclude = (values, params) => {
    const newEntries = { ...def.entries };
    for (const value of values) {
      if (keys.has(value)) {
        delete newEntries[value];
      } else
        throw new Error(`Key ${value} not found in enum`);
    }
    return new ZodEnum({
      ...def,
      checks: [],
      ...normalizeParams(params),
      entries: newEntries
    });
  };
});
function _enum(values, params) {
  const entries = Array.isArray(values) ? Object.fromEntries(values.map((v) => [v, v])) : values;
  return new ZodEnum({
    type: "enum",
    entries,
    ...normalizeParams(params)
  });
}
var ZodLiteral = /* @__PURE__ */ $constructor("ZodLiteral", (inst, def) => {
  $ZodLiteral.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => literalProcessor(inst, ctx, json, params);
  inst.values = new Set(def.values);
  Object.defineProperty(inst, "value", {
    get() {
      if (def.values.length > 1) {
        throw new Error("This schema contains multiple valid literal values. Use `.values` instead.");
      }
      return def.values[0];
    }
  });
});
function literal(value, params) {
  return new ZodLiteral({
    type: "literal",
    values: Array.isArray(value) ? value : [value],
    ...normalizeParams(params)
  });
}
var ZodTransform = /* @__PURE__ */ $constructor("ZodTransform", (inst, def) => {
  $ZodTransform.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => transformProcessor(inst, ctx, json, params);
  inst._zod.parse = (payload, _ctx) => {
    if (_ctx.direction === "backward") {
      throw new $ZodEncodeError(inst.constructor.name);
    }
    payload.addIssue = (issue2) => {
      if (typeof issue2 === "string") {
        payload.issues.push(issue(issue2, payload.value, def));
      } else {
        const _issue = issue2;
        if (_issue.fatal)
          _issue.continue = false;
        _issue.code ?? (_issue.code = "custom");
        _issue.input ?? (_issue.input = payload.value);
        _issue.inst ?? (_issue.inst = inst);
        payload.issues.push(issue(_issue));
      }
    };
    const output = def.transform(payload.value, payload);
    if (output instanceof Promise) {
      return output.then((output) => {
        payload.value = output;
        payload.fallback = true;
        return payload;
      });
    }
    payload.value = output;
    payload.fallback = true;
    return payload;
  };
});
function transform(fn) {
  return new ZodTransform({
    type: "transform",
    transform: fn
  });
}
var ZodOptional = /* @__PURE__ */ $constructor("ZodOptional", (inst, def) => {
  $ZodOptional.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => optionalProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function optional(innerType) {
  return new ZodOptional({
    type: "optional",
    innerType
  });
}
var ZodExactOptional = /* @__PURE__ */ $constructor("ZodExactOptional", (inst, def) => {
  $ZodExactOptional.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => optionalProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function exactOptional(innerType) {
  return new ZodExactOptional({
    type: "optional",
    innerType
  });
}
var ZodNullable = /* @__PURE__ */ $constructor("ZodNullable", (inst, def) => {
  $ZodNullable.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => nullableProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function nullable(innerType) {
  return new ZodNullable({
    type: "nullable",
    innerType
  });
}
var ZodDefault = /* @__PURE__ */ $constructor("ZodDefault", (inst, def) => {
  $ZodDefault.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => defaultProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
  inst.removeDefault = inst.unwrap;
});
function _default(innerType, defaultValue) {
  return new ZodDefault({
    type: "default",
    innerType,
    get defaultValue() {
      return typeof defaultValue === "function" ? defaultValue() : shallowClone(defaultValue);
    }
  });
}
var ZodPrefault = /* @__PURE__ */ $constructor("ZodPrefault", (inst, def) => {
  $ZodPrefault.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => prefaultProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function prefault(innerType, defaultValue) {
  return new ZodPrefault({
    type: "prefault",
    innerType,
    get defaultValue() {
      return typeof defaultValue === "function" ? defaultValue() : shallowClone(defaultValue);
    }
  });
}
var ZodNonOptional = /* @__PURE__ */ $constructor("ZodNonOptional", (inst, def) => {
  $ZodNonOptional.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => nonoptionalProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function nonoptional(innerType, params) {
  return new ZodNonOptional({
    type: "nonoptional",
    innerType,
    ...normalizeParams(params)
  });
}
var ZodCatch = /* @__PURE__ */ $constructor("ZodCatch", (inst, def) => {
  $ZodCatch.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => catchProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
  inst.removeCatch = inst.unwrap;
});
function _catch(innerType, catchValue) {
  return new ZodCatch({
    type: "catch",
    innerType,
    catchValue: typeof catchValue === "function" ? catchValue : () => catchValue
  });
}
var ZodPipe = /* @__PURE__ */ $constructor("ZodPipe", (inst, def) => {
  $ZodPipe.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => pipeProcessor(inst, ctx, json, params);
  inst.in = def.in;
  inst.out = def.out;
});
function pipe(in_, out) {
  return new ZodPipe({
    type: "pipe",
    in: in_,
    out
  });
}
var ZodReadonly = /* @__PURE__ */ $constructor("ZodReadonly", (inst, def) => {
  $ZodReadonly.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => readonlyProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function readonly(innerType) {
  return new ZodReadonly({
    type: "readonly",
    innerType
  });
}
var ZodCustom = /* @__PURE__ */ $constructor("ZodCustom", (inst, def) => {
  $ZodCustom.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => customProcessor(inst, ctx, json, params);
});
function refine(fn, _params = {}) {
  return _refine(ZodCustom, fn, _params);
}
function superRefine(fn, params) {
  return _superRefine(fn, params);
}
// node_modules/@hatch/space-sdk/index.ts
function defineAction(spec) {
  return spec;
}

// server/src/engine.ts
function runEngine(samplesIn, p) {
  const log = [];
  const samples = [...samplesIn].sort((a, b) => a.t - b.t);
  const first = samples[0];
  if (!first) {
    return {
      events: [],
      held: [],
      rawTransitions: 0,
      heldTransitions: 0,
      suppressed: 0,
      clamped: 0,
      scoredPlus: 0,
      scoredMinus: 0,
      inconclusive: 0,
      pending: 0,
      netPoints: 0,
      log: ["No samples supplied \u2014 nothing to score."]
    };
  }
  let clamped = 0;
  const clampedSeries = samples.map((s) => {
    if (s.c > p.rackFull)
      clamped += 1;
    return { t: s.t, c: Math.min(s.c, p.rackFull) };
  });
  log.push(`Loaded ${samples.length} samples \xB7 span ${first.t.toFixed(1)}s \u2192 ${samples[samples.length - 1]?.t.toFixed(1)}s.`);
  log.push(clamped > 0 ? `Clamp: ${clamped} sample(s) above rack capacity ${p.rackFull} pulled down to ${p.rackFull} (detector over-count).` : `Clamp: no samples above rack capacity ${p.rackFull}.`);
  let rawTransitions = 0;
  for (let i = 1;i < clampedSeries.length; i++) {
    if (clampedSeries[i]?.c !== clampedSeries[i - 1]?.c)
      rawTransitions += 1;
  }
  const transitions = [];
  const held = [];
  let level = first.c;
  let candValue = null;
  let candSince = 0;
  for (const s of clampedSeries) {
    if (s.c === level) {
      candValue = null;
    } else if (candValue === s.c) {
      if (s.t - candSince >= p.holdSeconds) {
        transitions.push({ t: candSince + p.holdSeconds, from: level, to: s.c });
        level = s.c;
        candValue = null;
      }
    } else {
      candValue = s.c;
      candSince = s.t;
    }
    held.push({ t: s.t, c: level });
  }
  const suppressed = Math.max(0, rawTransitions - transitions.length);
  log.push(`Hold filter (${p.holdSeconds}s): ${rawTransitions} raw level change(s) \u2192 ${transitions.length} held transition(s); ${suppressed} flicker change(s) suppressed.`);
  const events = [];
  const openTakes = [];
  let scoredPlus = 0;
  let scoredMinus = 0;
  let inconclusive = 0;
  for (const tr of transitions) {
    if (tr.to < tr.from) {
      for (let k = tr.to;k < tr.from; k++)
        openTakes.push(tr.t);
      log.push(`TAKE at ${tr.t.toFixed(1)}s \xB7 rack ${tr.from} \u2192 ${tr.to} (${tr.from - tr.to} unit(s) out, grace ${p.graceSeconds}s started).`);
    } else {
      for (let k = tr.from;k < tr.to; k++) {
        const takeT = openTakes.shift();
        if (takeT === undefined) {
          inconclusive += 1;
          events.push({
            t: tr.t,
            kind: "inconclusive",
            label: "Return \u2014 no matching take",
            from: tr.from,
            to: tr.to,
            durationSec: null,
            points: 0,
            scored: false,
            note: "RETURN_NO_TAKE \xB7 the take happened before this data starts, so it cannot be attributed. Inconclusive \u2014 never auto-scored."
          });
          log.push(`RETURN at ${tr.t.toFixed(1)}s \xB7 rack ${tr.from} \u2192 ${tr.to} \u2014 no open take to match \u2192 INCONCLUSIVE (RETURN_NO_TAKE), no score.`);
        } else {
          const dur = tr.t - takeT;
          if (dur <= p.graceSeconds) {
            scoredPlus += 1;
            events.push({
              t: tr.t,
              kind: "return",
              label: "Returned \u2014 re-racker scores",
              from: tr.from,
              to: tr.to,
              durationSec: Math.round(dur),
              points: p.ptsPlus,
              scored: true,
              note: `Take at ${takeT.toFixed(1)}s re-racked after ${Math.round(dur)}s \u2014 +${p.ptsPlus} to the returner. Returns score whenever they happen; the ${p.graceSeconds}s grace only decides the taker's \u22121.`
            });
            log.push(`RETURN at ${tr.t.toFixed(1)}s \xB7 rack ${tr.from} \u2192 ${tr.to} \u2014 matched take from ${takeT.toFixed(1)}s (${Math.round(dur)}s \u2264 ${p.graceSeconds}s grace) \u2192 +${p.ptsPlus} pt to the returner.`);
          } else {
            scoredMinus += 1;
            events.push({
              t: takeT + p.graceSeconds,
              kind: "missing",
              label: "Not returned \u2014 grace expired",
              from: tr.from,
              to: tr.to,
              durationSec: Math.round(dur),
              points: p.ptsMinus,
              scored: true,
              note: `Take at ${takeT.toFixed(1)}s was still out when the ${p.graceSeconds}s grace expired \u2192 ${p.ptsMinus} to the taker. It was re-racked later (see the return at ${tr.t.toFixed(1)}s).`
            });
            scoredPlus += 1;
            events.push({
              t: tr.t,
              kind: "return",
              label: "Returned late \u2014 re-racker scores",
              from: tr.from,
              to: tr.to,
              durationSec: Math.round(dur),
              points: p.ptsPlus,
              scored: true,
              note: `Take at ${takeT.toFixed(1)}s re-racked after ${Math.round(dur)}s \u2014 past the ${p.graceSeconds}s grace, so the taker's \u22121 stands, and the return itself scores +${p.ptsPlus} to whoever re-racked it: returns have no time limit.`
            });
            log.push(`RETURN (late) at ${tr.t.toFixed(1)}s \xB7 rack ${tr.from} \u2192 ${tr.to} \u2014 take from ${takeT.toFixed(1)}s: \u22121 already applied at grace expiry (${Math.round(dur)}s > ${p.graceSeconds}s) \u2192 +${p.ptsPlus} pt to the returner.`);
          }
        }
      }
    }
  }
  const lastT = samples[samples.length - 1]?.t ?? first.t;
  let pending = 0;
  for (const takeT of openTakes) {
    const age = lastT - takeT;
    if (age > p.graceSeconds) {
      scoredMinus += 1;
      events.push({
        t: takeT + p.graceSeconds,
        kind: "missing",
        label: "Not returned \u2014 grace expired",
        from: level,
        to: level,
        durationSec: Math.round(age),
        points: p.ptsMinus,
        scored: true,
        note: `Take at ${takeT.toFixed(1)}s still out at end of data (${Math.round(age)}s > ${p.graceSeconds}s grace).`
      });
      log.push(`MISSING \xB7 take from ${takeT.toFixed(1)}s never returned \u2014 grace expired at ${(takeT + p.graceSeconds).toFixed(1)}s \u2192 ${p.ptsMinus} pt.`);
    } else {
      pending += 1;
      events.push({
        t: takeT,
        kind: "pending",
        label: "Take still open",
        from: level,
        to: level,
        durationSec: Math.round(age),
        points: 0,
        scored: false,
        note: `Take at ${takeT.toFixed(1)}s is ${Math.round(age)}s old \u2014 still inside the ${p.graceSeconds}s grace at end of data.`
      });
      log.push(`PENDING \xB7 take from ${takeT.toFixed(1)}s still inside grace at end of data \u2014 not scored.`);
    }
  }
  events.sort((a, b) => a.t - b.t);
  const netPoints = scoredPlus * p.ptsPlus + scoredMinus * p.ptsMinus;
  log.push(`Done: ${scoredPlus} scored return(s), ${scoredMinus} missed, ${inconclusive} inconclusive, ${pending} pending \xB7 net ${netPoints > 0 ? "+" : ""}${netPoints} pt(s).`);
  return {
    events,
    held,
    rawTransitions,
    heldTransitions: transitions.length,
    suppressed,
    clamped,
    scoredPlus,
    scoredMinus,
    inconclusive,
    pending,
    netPoints,
    log
  };
}

// server/src/data/verifiedSegment.ts
var VERIFIED_SEGMENT = {
  name: "Verified segment \u2014 CAM 04, 3 Nov, minutes 23\u201324 (real pipeline output)",
  clipStartSec: 1380,
  sampleFps: 2.38,
  samples: [{ t: 1380, c: 31 }, { t: 1380.4, c: 31 }, { t: 1380.8, c: 31 }, { t: 1381.3, c: 31 }, { t: 1381.7, c: 31 }, { t: 1382.1, c: 31 }, { t: 1382.5, c: 32 }, { t: 1382.9, c: 32 }, { t: 1383.4, c: 32 }, { t: 1383.8, c: 32 }, { t: 1384.2, c: 32 }, { t: 1384.6, c: 32 }, { t: 1385, c: 32 }, { t: 1385.5, c: 32 }, { t: 1385.9, c: 32 }, { t: 1386.3, c: 32 }, { t: 1386.7, c: 32 }, { t: 1387.1, c: 32 }, { t: 1387.6, c: 32 }, { t: 1388, c: 32 }, { t: 1388.4, c: 32 }, { t: 1388.8, c: 32 }, { t: 1389.2, c: 32 }, { t: 1389.7, c: 32 }, { t: 1390.1, c: 32 }, { t: 1390.5, c: 32 }, { t: 1390.9, c: 32 }, { t: 1391.3, c: 32 }, { t: 1391.8, c: 32 }, { t: 1392.2, c: 32 }, { t: 1392.6, c: 32 }, { t: 1393, c: 32 }, { t: 1393.4, c: 32 }, { t: 1393.9, c: 32 }, { t: 1394.3, c: 32 }, { t: 1394.7, c: 32 }, { t: 1395.1, c: 32 }, { t: 1395.5, c: 32 }, { t: 1396, c: 32 }, { t: 1396.4, c: 32 }, { t: 1396.8, c: 32 }, { t: 1397.2, c: 32 }, { t: 1397.6, c: 32 }, { t: 1398.1, c: 32 }, { t: 1398.5, c: 32 }, { t: 1398.9, c: 32 }, { t: 1399.3, c: 32 }, { t: 1399.7, c: 32 }, { t: 1400.2, c: 32 }, { t: 1400.6, c: 32 }, { t: 1401, c: 32 }, { t: 1401.4, c: 32 }, { t: 1401.8, c: 32 }, { t: 1402.3, c: 32 }, { t: 1402.7, c: 32 }, { t: 1403.1, c: 32 }, { t: 1403.5, c: 32 }, { t: 1403.9, c: 32 }, { t: 1404.3, c: 32 }, { t: 1404.8, c: 32 }, { t: 1405.2, c: 32 }, { t: 1405.6, c: 32 }, { t: 1406, c: 32 }, { t: 1406.4, c: 32 }, { t: 1406.9, c: 32 }, { t: 1407.3, c: 32 }, { t: 1407.7, c: 32 }, { t: 1408.1, c: 32 }, { t: 1408.5, c: 32 }, { t: 1409, c: 32 }, { t: 1409.4, c: 32 }, { t: 1409.8, c: 32 }, { t: 1410.2, c: 32 }, { t: 1410.6, c: 32 }, { t: 1411.1, c: 32 }, { t: 1411.5, c: 32 }, { t: 1411.9, c: 32 }, { t: 1412.3, c: 32 }, { t: 1412.7, c: 32 }, { t: 1413.2, c: 32 }, { t: 1413.6, c: 32 }, { t: 1414, c: 32 }, { t: 1414.4, c: 32 }, { t: 1414.8, c: 32 }, { t: 1415.3, c: 32 }, { t: 1415.7, c: 32 }, { t: 1416.1, c: 32 }, { t: 1416.5, c: 32 }, { t: 1416.9, c: 32 }, { t: 1417.4, c: 32 }, { t: 1417.8, c: 32 }, { t: 1418.2, c: 32 }, { t: 1418.6, c: 32 }, { t: 1419, c: 32 }, { t: 1419.5, c: 32 }, { t: 1419.9, c: 32 }, { t: 1420.3, c: 32 }, { t: 1420.7, c: 32 }, { t: 1421.1, c: 32 }, { t: 1421.6, c: 32 }, { t: 1422, c: 32 }, { t: 1422.4, c: 32 }, { t: 1422.8, c: 32 }, { t: 1423.2, c: 32 }, { t: 1423.7, c: 32 }, { t: 1424.1, c: 32 }, { t: 1424.5, c: 32 }, { t: 1424.9, c: 32 }, { t: 1425.3, c: 32 }, { t: 1425.8, c: 32 }, { t: 1426.2, c: 32 }, { t: 1426.6, c: 32 }, { t: 1427, c: 32 }, { t: 1427.4, c: 32 }, { t: 1427.9, c: 32 }, { t: 1428.3, c: 32 }, { t: 1428.7, c: 32 }, { t: 1429.1, c: 32 }, { t: 1429.5, c: 32 }, { t: 1430, c: 32 }, { t: 1430.4, c: 32 }, { t: 1430.8, c: 32 }, { t: 1431.2, c: 32 }, { t: 1431.6, c: 32 }, { t: 1432.1, c: 32 }, { t: 1432.5, c: 32 }, { t: 1432.9, c: 32 }, { t: 1433.3, c: 32 }, { t: 1433.7, c: 32 }, { t: 1434.2, c: 32 }, { t: 1434.6, c: 32 }, { t: 1435, c: 32 }, { t: 1435.4, c: 32 }, { t: 1435.8, c: 32 }, { t: 1436.3, c: 32 }, { t: 1436.7, c: 32 }, { t: 1437.1, c: 32 }, { t: 1437.5, c: 32 }, { t: 1437.9, c: 32 }, { t: 1438.4, c: 32 }, { t: 1438.8, c: 32 }, { t: 1439.2, c: 32 }, { t: 1439.6, c: 32 }],
  raw: [31, 31, 31, 31, 32, 32, 32, 32, 32, 32, 32, 31, 31, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32]
};

// server/src/data/longSegment.ts
var LONG_SEGMENT = {
  name: "Long busy segment \u2014 CAM 04, 3 Nov, minutes 20\u201326 (real pipeline output)",
  clipStartSec: 1200,
  sampleFps: 2.38,
  samples: [{ t: 1200, c: 32 }, { t: 1200.4, c: 32 }, { t: 1200.8, c: 32 }, { t: 1201.3, c: 32 }, { t: 1201.7, c: 32 }, { t: 1202.1, c: 33 }, { t: 1202.5, c: 33 }, { t: 1202.9, c: 33 }, { t: 1203.4, c: 32 }, { t: 1203.8, c: 32 }, { t: 1204.2, c: 32 }, { t: 1204.6, c: 32 }, { t: 1205, c: 32 }, { t: 1205.5, c: 32 }, { t: 1205.9, c: 32 }, { t: 1206.3, c: 32 }, { t: 1206.7, c: 32 }, { t: 1207.1, c: 32 }, { t: 1207.6, c: 32 }, { t: 1208, c: 33 }, { t: 1208.4, c: 33 }, { t: 1208.8, c: 33 }, { t: 1209.2, c: 33 }, { t: 1209.7, c: 33 }, { t: 1210.1, c: 33 }, { t: 1210.5, c: 33 }, { t: 1210.9, c: 33 }, { t: 1211.3, c: 33 }, { t: 1211.8, c: 33 }, { t: 1212.2, c: 32 }, { t: 1212.6, c: 32 }, { t: 1213, c: 32 }, { t: 1213.4, c: 32 }, { t: 1213.9, c: 32 }, { t: 1214.3, c: 32 }, { t: 1214.7, c: 32 }, { t: 1215.1, c: 32 }, { t: 1215.5, c: 33 }, { t: 1216, c: 33 }, { t: 1216.4, c: 33 }, { t: 1216.8, c: 33 }, { t: 1217.2, c: 33 }, { t: 1217.6, c: 33 }, { t: 1218.1, c: 33 }, { t: 1218.5, c: 33 }, { t: 1218.9, c: 33 }, { t: 1219.3, c: 33 }, { t: 1219.7, c: 33 }, { t: 1220.2, c: 33 }, { t: 1220.6, c: 33 }, { t: 1221, c: 33 }, { t: 1221.4, c: 33 }, { t: 1221.8, c: 33 }, { t: 1222.3, c: 33 }, { t: 1222.7, c: 33 }, { t: 1223.1, c: 33 }, { t: 1223.5, c: 33 }, { t: 1223.9, c: 33 }, { t: 1224.3, c: 33 }, { t: 1224.8, c: 32 }, { t: 1225.2, c: 32 }, { t: 1225.6, c: 32 }, { t: 1226, c: 32 }, { t: 1226.4, c: 32 }, { t: 1226.9, c: 32 }, { t: 1227.3, c: 32 }, { t: 1227.7, c: 32 }, { t: 1228.1, c: 32 }, { t: 1228.5, c: 32 }, { t: 1229, c: 32 }, { t: 1229.4, c: 32 }, { t: 1229.8, c: 32 }, { t: 1230.2, c: 32 }, { t: 1230.6, c: 32 }, { t: 1231.1, c: 32 }, { t: 1231.5, c: 32 }, { t: 1231.9, c: 32 }, { t: 1232.3, c: 32 }, { t: 1232.7, c: 32 }, { t: 1233.2, c: 32 }, { t: 1233.6, c: 32 }, { t: 1234, c: 32 }, { t: 1234.4, c: 32 }, { t: 1234.8, c: 32 }, { t: 1235.3, c: 32 }, { t: 1235.7, c: 33 }, { t: 1236.1, c: 33 }, { t: 1236.5, c: 33 }, { t: 1236.9, c: 33 }, { t: 1237.4, c: 33 }, { t: 1237.8, c: 32 }, { t: 1238.2, c: 32 }, { t: 1238.6, c: 32 }, { t: 1239, c: 32 }, { t: 1239.5, c: 32 }, { t: 1239.9, c: 32 }, { t: 1240.3, c: 32 }, { t: 1240.7, c: 33 }, { t: 1241.1, c: 33 }, { t: 1241.6, c: 33 }, { t: 1242, c: 33 }, { t: 1242.4, c: 32 }, { t: 1242.8, c: 32 }, { t: 1243.2, c: 32 }, { t: 1243.7, c: 32 }, { t: 1244.1, c: 33 }, { t: 1244.5, c: 33 }, { t: 1244.9, c: 33 }, { t: 1245.3, c: 33 }, { t: 1245.8, c: 33 }, { t: 1246.2, c: 33 }, { t: 1246.6, c: 33 }, { t: 1247, c: 33 }, { t: 1247.4, c: 34 }, { t: 1247.9, c: 34 }, { t: 1248.3, c: 33 }, { t: 1248.7, c: 33 }, { t: 1249.1, c: 33 }, { t: 1249.5, c: 33 }, { t: 1250, c: 32 }, { t: 1250.4, c: 32 }, { t: 1250.8, c: 32 }, { t: 1251.2, c: 32 }, { t: 1251.6, c: 31 }, { t: 1252.1, c: 31 }, { t: 1252.5, c: 31 }, { t: 1252.9, c: 32 }, { t: 1253.3, c: 32 }, { t: 1253.7, c: 32 }, { t: 1254.2, c: 32 }, { t: 1254.6, c: 32 }, { t: 1255, c: 32 }, { t: 1255.4, c: 32 }, { t: 1255.8, c: 32 }, { t: 1256.3, c: 32 }, { t: 1256.7, c: 33 }, { t: 1257.1, c: 33 }, { t: 1257.5, c: 33 }, { t: 1257.9, c: 33 }, { t: 1258.4, c: 33 }, { t: 1258.8, c: 33 }, { t: 1259.2, c: 33 }, { t: 1259.6, c: 33 }, { t: 1260, c: 33 }, { t: 1260.5, c: 32 }, { t: 1260.9, c: 32 }, { t: 1261.3, c: 32 }, { t: 1261.7, c: 33 }, { t: 1262.1, c: 33 }, { t: 1262.6, c: 33 }, { t: 1263, c: 33 }, { t: 1263.4, c: 33 }, { t: 1263.8, c: 33 }, { t: 1264.2, c: 33 }, { t: 1264.7, c: 33 }, { t: 1265.1, c: 33 }, { t: 1265.5, c: 32 }, { t: 1265.9, c: 32 }, { t: 1266.3, c: 32 }, { t: 1266.8, c: 32 }, { t: 1267.2, c: 32 }, { t: 1267.6, c: 32 }, { t: 1268, c: 32 }, { t: 1268.4, c: 32 }, { t: 1268.9, c: 32 }, { t: 1269.3, c: 33 }, { t: 1269.7, c: 32 }, { t: 1270.1, c: 32 }, { t: 1270.5, c: 32 }, { t: 1271, c: 33 }, { t: 1271.4, c: 32 }, { t: 1271.8, c: 32 }, { t: 1272.2, c: 33 }, { t: 1272.6, c: 32 }, { t: 1273, c: 32 }, { t: 1273.5, c: 32 }, { t: 1273.9, c: 32 }, { t: 1274.3, c: 32 }, { t: 1274.7, c: 32 }, { t: 1275.1, c: 32 }, { t: 1275.6, c: 32 }, { t: 1276, c: 33 }, { t: 1276.4, c: 33 }, { t: 1276.8, c: 33 }, { t: 1277.2, c: 33 }, { t: 1277.7, c: 33 }, { t: 1278.1, c: 32 }, { t: 1278.5, c: 32 }, { t: 1278.9, c: 32 }, { t: 1279.3, c: 32 }, { t: 1279.8, c: 33 }, { t: 1280.2, c: 33 }, { t: 1280.6, c: 33 }, { t: 1281, c: 33 }, { t: 1281.4, c: 33 }, { t: 1281.9, c: 33 }, { t: 1282.3, c: 33 }, { t: 1282.7, c: 33 }, { t: 1283.1, c: 33 }, { t: 1283.5, c: 33 }, { t: 1284, c: 33 }, { t: 1284.4, c: 33 }, { t: 1284.8, c: 32 }, { t: 1285.2, c: 32 }, { t: 1285.6, c: 32 }, { t: 1286.1, c: 32 }, { t: 1286.5, c: 32 }, { t: 1286.9, c: 32 }, { t: 1287.3, c: 32 }, { t: 1287.7, c: 32 }, { t: 1288.2, c: 32 }, { t: 1288.6, c: 32 }, { t: 1289, c: 32 }, { t: 1289.4, c: 32 }, { t: 1289.8, c: 32 }, { t: 1290.3, c: 32 }, { t: 1290.7, c: 32 }, { t: 1291.1, c: 32 }, { t: 1291.5, c: 32 }, { t: 1291.9, c: 32 }, { t: 1292.4, c: 32 }, { t: 1292.8, c: 32 }, { t: 1293.2, c: 32 }, { t: 1293.6, c: 32 }, { t: 1294, c: 32 }, { t: 1294.5, c: 32 }, { t: 1294.9, c: 32 }, { t: 1295.3, c: 32 }, { t: 1295.7, c: 32 }, { t: 1296.1, c: 32 }, { t: 1296.6, c: 32 }, { t: 1297, c: 32 }, { t: 1297.4, c: 32 }, { t: 1297.8, c: 32 }, { t: 1298.2, c: 32 }, { t: 1298.7, c: 32 }, { t: 1299.1, c: 32 }, { t: 1299.5, c: 32 }, { t: 1299.9, c: 32 }, { t: 1300.3, c: 33 }, { t: 1300.8, c: 33 }, { t: 1301.2, c: 33 }, { t: 1301.6, c: 33 }, { t: 1302, c: 33 }, { t: 1302.4, c: 33 }, { t: 1302.9, c: 32 }, { t: 1303.3, c: 32 }, { t: 1303.7, c: 32 }, { t: 1304.1, c: 32 }, { t: 1304.5, c: 32 }, { t: 1305, c: 32 }, { t: 1305.4, c: 32 }, { t: 1305.8, c: 32 }, { t: 1306.2, c: 32 }, { t: 1306.6, c: 32 }, { t: 1307.1, c: 32 }, { t: 1307.5, c: 32 }, { t: 1307.9, c: 32 }, { t: 1308.3, c: 32 }, { t: 1308.7, c: 32 }, { t: 1309.2, c: 33 }, { t: 1309.6, c: 33 }, { t: 1310, c: 33 }, { t: 1310.4, c: 33 }, { t: 1310.8, c: 33 }, { t: 1311.3, c: 33 }, { t: 1311.7, c: 33 }, { t: 1312.1, c: 33 }, { t: 1312.5, c: 33 }, { t: 1312.9, c: 33 }, { t: 1313.4, c: 32 }, { t: 1313.8, c: 32 }, { t: 1314.2, c: 32 }, { t: 1314.6, c: 32 }, { t: 1315, c: 32 }, { t: 1315.5, c: 32 }, { t: 1315.9, c: 32 }, { t: 1316.3, c: 32 }, { t: 1316.7, c: 32 }, { t: 1317.1, c: 32 }, { t: 1317.6, c: 32 }, { t: 1318, c: 32 }, { t: 1318.4, c: 32 }, { t: 1318.8, c: 32 }, { t: 1319.2, c: 32 }, { t: 1319.7, c: 32 }, { t: 1320.1, c: 32 }, { t: 1320.5, c: 32 }, { t: 1320.9, c: 32 }, { t: 1321.3, c: 32 }, { t: 1321.7, c: 32 }, { t: 1322.2, c: 33 }, { t: 1322.6, c: 33 }, { t: 1323, c: 33 }, { t: 1323.4, c: 33 }, { t: 1323.8, c: 33 }, { t: 1324.3, c: 33 }, { t: 1324.7, c: 33 }, { t: 1325.1, c: 33 }, { t: 1325.5, c: 33 }, { t: 1325.9, c: 32 }, { t: 1326.4, c: 32 }, { t: 1326.8, c: 32 }, { t: 1327.2, c: 32 }, { t: 1327.6, c: 32 }, { t: 1328, c: 32 }, { t: 1328.5, c: 32 }, { t: 1328.9, c: 33 }, { t: 1329.3, c: 33 }, { t: 1329.7, c: 33 }, { t: 1330.1, c: 33 }, { t: 1330.6, c: 33 }, { t: 1331, c: 33 }, { t: 1331.4, c: 33 }, { t: 1331.8, c: 33 }, { t: 1332.2, c: 33 }, { t: 1332.7, c: 33 }, { t: 1333.1, c: 33 }, { t: 1333.5, c: 33 }, { t: 1333.9, c: 33 }, { t: 1334.3, c: 33 }, { t: 1334.8, c: 32 }, { t: 1335.2, c: 32 }, { t: 1335.6, c: 32 }, { t: 1336, c: 32 }, { t: 1336.4, c: 32 }, { t: 1336.9, c: 33 }, { t: 1337.3, c: 33 }, { t: 1337.7, c: 33 }, { t: 1338.1, c: 33 }, { t: 1338.5, c: 32 }, { t: 1339, c: 32 }, { t: 1339.4, c: 32 }, { t: 1339.8, c: 32 }, { t: 1340.2, c: 32 }, { t: 1340.6, c: 32 }, { t: 1341.1, c: 31 }, { t: 1341.5, c: 31 }, { t: 1341.9, c: 31 }, { t: 1342.3, c: 31 }, { t: 1342.7, c: 31 }, { t: 1343.2, c: 31 }, { t: 1343.6, c: 31 }, { t: 1344, c: 31 }, { t: 1344.4, c: 31 }, { t: 1344.8, c: 32 }, { t: 1345.3, c: 31 }, { t: 1345.7, c: 31 }, { t: 1346.1, c: 31 }, { t: 1346.5, c: 31 }, { t: 1346.9, c: 31 }, { t: 1347.4, c: 31 }, { t: 1347.8, c: 31 }, { t: 1348.2, c: 31 }, { t: 1348.6, c: 31 }, { t: 1349, c: 31 }, { t: 1349.5, c: 31 }, { t: 1349.9, c: 31 }, { t: 1350.3, c: 31 }, { t: 1350.7, c: 31 }, { t: 1351.1, c: 31 }, { t: 1351.6, c: 31 }, { t: 1352, c: 31 }, { t: 1352.4, c: 31 }, { t: 1352.8, c: 31 }, { t: 1353.2, c: 31 }, { t: 1353.7, c: 31 }, { t: 1354.1, c: 31 }, { t: 1354.5, c: 32 }, { t: 1354.9, c: 32 }, { t: 1355.3, c: 32 }, { t: 1355.8, c: 32 }, { t: 1356.2, c: 32 }, { t: 1356.6, c: 32 }, { t: 1357, c: 32 }, { t: 1357.4, c: 32 }, { t: 1357.9, c: 32 }, { t: 1358.3, c: 31 }, { t: 1358.7, c: 31 }, { t: 1359.1, c: 31 }, { t: 1359.5, c: 31 }, { t: 1360, c: 31 }, { t: 1360.4, c: 31 }, { t: 1360.8, c: 31 }, { t: 1361.2, c: 32 }, { t: 1361.6, c: 32 }, { t: 1362.1, c: 31 }, { t: 1362.5, c: 32 }, { t: 1362.9, c: 32 }, { t: 1363.3, c: 32 }, { t: 1363.7, c: 32 }, { t: 1364.2, c: 32 }, { t: 1364.6, c: 32 }, { t: 1365, c: 32 }, { t: 1365.4, c: 32 }, { t: 1365.8, c: 32 }, { t: 1366.3, c: 32 }, { t: 1366.7, c: 32 }, { t: 1367.1, c: 31 }, { t: 1367.5, c: 31 }, { t: 1367.9, c: 32 }, { t: 1368.3, c: 32 }, { t: 1368.8, c: 32 }, { t: 1369.2, c: 32 }, { t: 1369.6, c: 32 }, { t: 1370, c: 32 }, { t: 1370.4, c: 32 }, { t: 1370.9, c: 32 }, { t: 1371.3, c: 32 }, { t: 1371.7, c: 32 }, { t: 1372.1, c: 32 }, { t: 1372.5, c: 32 }, { t: 1373, c: 32 }, { t: 1373.4, c: 31 }, { t: 1373.8, c: 31 }, { t: 1374.2, c: 31 }, { t: 1374.6, c: 31 }, { t: 1375.1, c: 31 }, { t: 1375.5, c: 32 }, { t: 1375.9, c: 31 }, { t: 1376.3, c: 31 }, { t: 1376.7, c: 32 }, { t: 1377.2, c: 31 }, { t: 1377.6, c: 31 }, { t: 1378, c: 32 }, { t: 1378.4, c: 33 }, { t: 1378.8, c: 33 }, { t: 1379.3, c: 33 }, { t: 1379.7, c: 32 }, { t: 1380.1, c: 32 }, { t: 1380.5, c: 32 }, { t: 1380.9, c: 32 }, { t: 1381.4, c: 31 }, { t: 1381.8, c: 31 }, { t: 1382.2, c: 31 }, { t: 1382.6, c: 31 }, { t: 1383, c: 32 }, { t: 1383.5, c: 32 }, { t: 1383.9, c: 32 }, { t: 1384.3, c: 32 }, { t: 1384.7, c: 32 }, { t: 1385.1, c: 33 }, { t: 1385.6, c: 33 }, { t: 1386, c: 33 }, { t: 1386.4, c: 33 }, { t: 1386.8, c: 33 }, { t: 1387.2, c: 33 }, { t: 1387.7, c: 33 }, { t: 1388.1, c: 33 }, { t: 1388.5, c: 33 }, { t: 1388.9, c: 33 }, { t: 1389.3, c: 33 }, { t: 1389.8, c: 33 }, { t: 1390.2, c: 33 }, { t: 1390.6, c: 33 }, { t: 1391, c: 33 }, { t: 1391.4, c: 33 }, { t: 1391.9, c: 33 }, { t: 1392.3, c: 33 }, { t: 1392.7, c: 33 }, { t: 1393.1, c: 33 }, { t: 1393.5, c: 34 }, { t: 1394, c: 34 }, { t: 1394.4, c: 34 }, { t: 1394.8, c: 34 }, { t: 1395.2, c: 33 }, { t: 1395.6, c: 33 }, { t: 1396.1, c: 33 }, { t: 1396.5, c: 33 }, { t: 1396.9, c: 33 }, { t: 1397.3, c: 34 }, { t: 1397.7, c: 34 }, { t: 1398.2, c: 34 }, { t: 1398.6, c: 34 }, { t: 1399, c: 34 }, { t: 1399.4, c: 33 }, { t: 1399.8, c: 33 }, { t: 1400.3, c: 33 }, { t: 1400.7, c: 33 }, { t: 1401.1, c: 33 }, { t: 1401.5, c: 34 }, { t: 1401.9, c: 34 }, { t: 1402.4, c: 35 }, { t: 1402.8, c: 35 }, { t: 1403.2, c: 35 }, { t: 1403.6, c: 35 }, { t: 1404, c: 35 }, { t: 1404.5, c: 34 }, { t: 1404.9, c: 34 }, { t: 1405.3, c: 33 }, { t: 1405.7, c: 33 }, { t: 1406.1, c: 33 }, { t: 1406.6, c: 33 }, { t: 1407, c: 33 }, { t: 1407.4, c: 33 }, { t: 1407.8, c: 33 }, { t: 1408.2, c: 33 }, { t: 1408.7, c: 33 }, { t: 1409.1, c: 33 }, { t: 1409.5, c: 33 }, { t: 1409.9, c: 33 }, { t: 1410.3, c: 33 }, { t: 1410.8, c: 33 }, { t: 1411.2, c: 34 }, { t: 1411.6, c: 34 }, { t: 1412, c: 34 }, { t: 1412.4, c: 33 }, { t: 1412.9, c: 33 }, { t: 1413.3, c: 33 }, { t: 1413.7, c: 33 }, { t: 1414.1, c: 33 }, { t: 1414.5, c: 33 }, { t: 1415, c: 33 }, { t: 1415.4, c: 33 }, { t: 1415.8, c: 33 }, { t: 1416.2, c: 33 }, { t: 1416.6, c: 33 }, { t: 1417, c: 33 }, { t: 1417.5, c: 33 }, { t: 1417.9, c: 33 }, { t: 1418.3, c: 33 }, { t: 1418.7, c: 34 }, { t: 1419.1, c: 33 }, { t: 1419.6, c: 33 }, { t: 1420, c: 34 }, { t: 1420.4, c: 34 }, { t: 1420.8, c: 34 }, { t: 1421.2, c: 34 }, { t: 1421.7, c: 34 }, { t: 1422.1, c: 34 }, { t: 1422.5, c: 33 }, { t: 1422.9, c: 33 }, { t: 1423.3, c: 33 }, { t: 1423.8, c: 33 }, { t: 1424.2, c: 33 }, { t: 1424.6, c: 33 }, { t: 1425, c: 33 }, { t: 1425.4, c: 33 }, { t: 1425.9, c: 33 }, { t: 1426.3, c: 33 }, { t: 1426.7, c: 33 }, { t: 1427.1, c: 34 }, { t: 1427.5, c: 34 }, { t: 1428, c: 34 }, { t: 1428.4, c: 34 }, { t: 1428.8, c: 34 }, { t: 1429.2, c: 34 }, { t: 1429.6, c: 34 }, { t: 1430.1, c: 34 }, { t: 1430.5, c: 34 }, { t: 1430.9, c: 33 }, { t: 1431.3, c: 33 }, { t: 1431.7, c: 33 }, { t: 1432.2, c: 33 }, { t: 1432.6, c: 33 }, { t: 1433, c: 34 }, { t: 1433.4, c: 34 }, { t: 1433.8, c: 34 }, { t: 1434.3, c: 34 }, { t: 1434.7, c: 33 }, { t: 1435.1, c: 33 }, { t: 1435.5, c: 33 }, { t: 1435.9, c: 33 }, { t: 1436.4, c: 33 }, { t: 1436.8, c: 33 }, { t: 1437.2, c: 33 }, { t: 1437.6, c: 33 }, { t: 1438, c: 33 }, { t: 1438.5, c: 33 }, { t: 1438.9, c: 33 }, { t: 1439.3, c: 33 }, { t: 1439.7, c: 33 }, { t: 1440.1, c: 33 }, { t: 1440.6, c: 33 }, { t: 1441, c: 33 }, { t: 1441.4, c: 33 }, { t: 1441.8, c: 33 }, { t: 1442.2, c: 33 }, { t: 1442.7, c: 33 }, { t: 1443.1, c: 33 }, { t: 1443.5, c: 33 }, { t: 1443.9, c: 33 }, { t: 1444.3, c: 33 }, { t: 1444.8, c: 33 }, { t: 1445.2, c: 33 }, { t: 1445.6, c: 33 }, { t: 1446, c: 33 }, { t: 1446.4, c: 33 }, { t: 1446.9, c: 33 }, { t: 1447.3, c: 34 }, { t: 1447.7, c: 34 }, { t: 1448.1, c: 34 }, { t: 1448.5, c: 34 }, { t: 1449, c: 34 }, { t: 1449.4, c: 34 }, { t: 1449.8, c: 34 }, { t: 1450.2, c: 34 }, { t: 1450.6, c: 34 }, { t: 1451.1, c: 34 }, { t: 1451.5, c: 34 }, { t: 1451.9, c: 33 }, { t: 1452.3, c: 33 }, { t: 1452.7, c: 33 }, { t: 1453.2, c: 33 }, { t: 1453.6, c: 33 }, { t: 1454, c: 33 }, { t: 1454.4, c: 33 }, { t: 1454.8, c: 33 }, { t: 1455.3, c: 33 }, { t: 1455.7, c: 33 }, { t: 1456.1, c: 33 }, { t: 1456.5, c: 33 }, { t: 1456.9, c: 34 }, { t: 1457.4, c: 34 }, { t: 1457.8, c: 33 }, { t: 1458.2, c: 33 }, { t: 1458.6, c: 33 }, { t: 1459, c: 33 }, { t: 1459.5, c: 33 }, { t: 1459.9, c: 33 }, { t: 1460.3, c: 33 }, { t: 1460.7, c: 33 }, { t: 1461.1, c: 33 }, { t: 1461.6, c: 33 }, { t: 1462, c: 33 }, { t: 1462.4, c: 32 }, { t: 1462.8, c: 32 }, { t: 1463.2, c: 32 }, { t: 1463.7, c: 32 }, { t: 1464.1, c: 32 }, { t: 1464.5, c: 33 }, { t: 1464.9, c: 34 }, { t: 1465.3, c: 34 }, { t: 1465.7, c: 34 }, { t: 1466.2, c: 34 }, { t: 1466.6, c: 34 }, { t: 1467, c: 34 }, { t: 1467.4, c: 34 }, { t: 1467.8, c: 34 }, { t: 1468.3, c: 34 }, { t: 1468.7, c: 34 }, { t: 1469.1, c: 34 }, { t: 1469.5, c: 34 }, { t: 1469.9, c: 34 }, { t: 1470.4, c: 34 }, { t: 1470.8, c: 33 }, { t: 1471.2, c: 33 }, { t: 1471.6, c: 33 }, { t: 1472, c: 33 }, { t: 1472.5, c: 33 }, { t: 1472.9, c: 33 }, { t: 1473.3, c: 33 }, { t: 1473.7, c: 33 }, { t: 1474.1, c: 33 }, { t: 1474.6, c: 34 }, { t: 1475, c: 34 }, { t: 1475.4, c: 34 }, { t: 1475.8, c: 34 }, { t: 1476.2, c: 34 }, { t: 1476.7, c: 34 }, { t: 1477.1, c: 34 }, { t: 1477.5, c: 34 }, { t: 1477.9, c: 34 }, { t: 1478.3, c: 34 }, { t: 1478.8, c: 34 }, { t: 1479.2, c: 34 }, { t: 1479.6, c: 34 }, { t: 1480, c: 33 }, { t: 1480.4, c: 34 }, { t: 1480.9, c: 34 }, { t: 1481.3, c: 34 }, { t: 1481.7, c: 34 }, { t: 1482.1, c: 34 }, { t: 1482.5, c: 34 }, { t: 1483, c: 34 }, { t: 1483.4, c: 34 }, { t: 1483.8, c: 33 }, { t: 1484.2, c: 33 }, { t: 1484.6, c: 33 }, { t: 1485.1, c: 33 }, { t: 1485.5, c: 33 }, { t: 1485.9, c: 32 }, { t: 1486.3, c: 32 }, { t: 1486.7, c: 32 }, { t: 1487.2, c: 32 }, { t: 1487.6, c: 32 }, { t: 1488, c: 32 }, { t: 1488.4, c: 32 }, { t: 1488.8, c: 32 }, { t: 1489.3, c: 33 }, { t: 1489.7, c: 33 }, { t: 1490.1, c: 32 }, { t: 1490.5, c: 32 }, { t: 1490.9, c: 33 }, { t: 1491.4, c: 32 }, { t: 1491.8, c: 33 }, { t: 1492.2, c: 33 }, { t: 1492.6, c: 33 }, { t: 1493, c: 33 }, { t: 1493.5, c: 33 }, { t: 1493.9, c: 32 }, { t: 1494.3, c: 32 }, { t: 1494.7, c: 32 }, { t: 1495.1, c: 32 }, { t: 1495.6, c: 33 }, { t: 1496, c: 33 }, { t: 1496.4, c: 33 }, { t: 1496.8, c: 33 }, { t: 1497.2, c: 33 }, { t: 1497.7, c: 32 }, { t: 1498.1, c: 32 }, { t: 1498.5, c: 32 }, { t: 1498.9, c: 32 }, { t: 1499.3, c: 32 }, { t: 1499.8, c: 32 }, { t: 1500.2, c: 32 }, { t: 1500.6, c: 32 }, { t: 1501, c: 33 }, { t: 1501.4, c: 33 }, { t: 1501.9, c: 33 }, { t: 1502.3, c: 33 }, { t: 1502.7, c: 33 }, { t: 1503.1, c: 33 }, { t: 1503.5, c: 32 }, { t: 1504, c: 32 }, { t: 1504.4, c: 32 }, { t: 1504.8, c: 32 }, { t: 1505.2, c: 32 }, { t: 1505.6, c: 32 }, { t: 1506.1, c: 32 }, { t: 1506.5, c: 32 }, { t: 1506.9, c: 33 }, { t: 1507.3, c: 33 }, { t: 1507.7, c: 33 }, { t: 1508.2, c: 33 }, { t: 1508.6, c: 33 }, { t: 1509, c: 33 }, { t: 1509.4, c: 33 }, { t: 1509.8, c: 33 }, { t: 1510.3, c: 32 }, { t: 1510.7, c: 32 }, { t: 1511.1, c: 32 }, { t: 1511.5, c: 32 }, { t: 1511.9, c: 32 }, { t: 1512.3, c: 32 }, { t: 1512.8, c: 33 }, { t: 1513.2, c: 33 }, { t: 1513.6, c: 33 }, { t: 1514, c: 33 }, { t: 1514.4, c: 34 }, { t: 1514.9, c: 34 }, { t: 1515.3, c: 34 }, { t: 1515.7, c: 34 }, { t: 1516.1, c: 34 }, { t: 1516.5, c: 33 }, { t: 1517, c: 33 }, { t: 1517.4, c: 33 }, { t: 1517.8, c: 33 }, { t: 1518.2, c: 33 }, { t: 1518.6, c: 33 }, { t: 1519.1, c: 33 }, { t: 1519.5, c: 33 }, { t: 1519.9, c: 33 }, { t: 1520.3, c: 33 }, { t: 1520.7, c: 33 }, { t: 1521.2, c: 32 }, { t: 1521.6, c: 32 }, { t: 1522, c: 32 }, { t: 1522.4, c: 32 }, { t: 1522.8, c: 32 }, { t: 1523.3, c: 32 }, { t: 1523.7, c: 32 }, { t: 1524.1, c: 31 }, { t: 1524.5, c: 31 }, { t: 1524.9, c: 31 }, { t: 1525.4, c: 31 }, { t: 1525.8, c: 31 }, { t: 1526.2, c: 31 }, { t: 1526.6, c: 31 }, { t: 1527, c: 31 }, { t: 1527.5, c: 31 }, { t: 1527.9, c: 31 }, { t: 1528.3, c: 31 }, { t: 1528.7, c: 31 }, { t: 1529.1, c: 31 }, { t: 1529.6, c: 31 }, { t: 1530, c: 31 }, { t: 1530.4, c: 31 }, { t: 1530.8, c: 31 }, { t: 1531.2, c: 31 }, { t: 1531.7, c: 31 }, { t: 1532.1, c: 31 }, { t: 1532.5, c: 31 }, { t: 1532.9, c: 31 }, { t: 1533.3, c: 31 }, { t: 1533.8, c: 31 }, { t: 1534.2, c: 31 }, { t: 1534.6, c: 31 }, { t: 1535, c: 31 }, { t: 1535.4, c: 31 }, { t: 1535.9, c: 31 }, { t: 1536.3, c: 32 }, { t: 1536.7, c: 33 }, { t: 1537.1, c: 33 }, { t: 1537.5, c: 33 }, { t: 1538, c: 31 }, { t: 1538.4, c: 31 }, { t: 1538.8, c: 31 }, { t: 1539.2, c: 31 }, { t: 1539.6, c: 31 }, { t: 1540.1, c: 31 }, { t: 1540.5, c: 31 }, { t: 1540.9, c: 31 }, { t: 1541.3, c: 31 }, { t: 1541.7, c: 31 }, { t: 1542.2, c: 31 }, { t: 1542.6, c: 31 }, { t: 1543, c: 31 }, { t: 1543.4, c: 31 }, { t: 1543.8, c: 31 }, { t: 1544.3, c: 31 }, { t: 1544.7, c: 31 }, { t: 1545.1, c: 31 }, { t: 1545.5, c: 31 }, { t: 1545.9, c: 31 }, { t: 1546.4, c: 31 }, { t: 1546.8, c: 31 }, { t: 1547.2, c: 31 }, { t: 1547.6, c: 31 }, { t: 1548, c: 31 }, { t: 1548.5, c: 31 }, { t: 1548.9, c: 31 }, { t: 1549.3, c: 31 }, { t: 1549.7, c: 31 }, { t: 1550.1, c: 31 }, { t: 1550.6, c: 31 }, { t: 1551, c: 32 }, { t: 1551.4, c: 32 }, { t: 1551.8, c: 32 }, { t: 1552.2, c: 32 }, { t: 1552.7, c: 31 }, { t: 1553.1, c: 31 }, { t: 1553.5, c: 31 }, { t: 1553.9, c: 31 }, { t: 1554.3, c: 31 }, { t: 1554.8, c: 32 }, { t: 1555.2, c: 32 }, { t: 1555.6, c: 31 }, { t: 1556, c: 31 }, { t: 1556.4, c: 31 }, { t: 1556.9, c: 31 }, { t: 1557.3, c: 31 }, { t: 1557.7, c: 31 }, { t: 1558.1, c: 31 }, { t: 1558.5, c: 31 }, { t: 1559, c: 31 }, { t: 1559.4, c: 31 }, { t: 1559.8, c: 31 }],
  raw: [32, 32, 32, 33, 33, 33, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 33, 33, 33, 33, 33, 33, 34, 33, 33, 32, 33, 32, 32, 32, 32, 32, 32, 33, 32, 33, 33, 33, 33, 33, 33, 34, 34, 33, 33, 33, 34, 34, 32, 32, 33, 34, 33, 33, 33, 33, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 33, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 33, 33, 33, 33, 33, 32, 32, 32, 32, 32, 32, 32, 33, 33, 33, 32, 33, 32, 32, 32, 33, 33, 33, 33, 33, 33, 33, 34, 34, 33, 34, 33, 33, 32, 33, 32, 32, 32, 31, 31, 31, 32, 32, 34, 32, 33, 32, 32, 32, 32, 33, 33, 33, 33, 34, 33, 33, 33, 33, 32, 32, 32, 34, 33, 33, 33, 33, 33, 33, 34, 32, 32, 33, 32, 32, 32, 32, 32, 33, 33, 32, 32, 33, 32, 32, 33, 34, 32, 32, 33, 32, 32, 32, 32, 32, 33, 32, 33, 33, 33, 33, 32, 32, 32, 33, 32, 33, 33, 34, 34, 33, 33, 33, 33, 34, 32, 33, 33, 32, 32, 32, 32, 33, 32, 33, 32, 32, 33, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 33, 32, 32, 32, 33, 32, 32, 32, 32, 32, 32, 32, 33, 32, 32, 33, 33, 34, 33, 34, 32, 32, 32, 32, 32, 32, 33, 32, 32, 33, 32, 32, 32, 32, 32, 33, 33, 33, 33, 33, 32, 33, 33, 33, 33, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 32, 33, 33, 33, 33, 32, 32, 34, 33, 33, 32, 32, 32, 32, 32, 34, 32, 33, 32, 33, 33, 33, 33, 33, 33, 32, 32, 33, 33, 33, 32, 32, 33, 32, 32, 32, 33, 33, 33, 33, 32, 32, 32, 32, 32, 32, 31, 31, 31, 31, 32, 31, 31, 32, 31, 31, 32, 32, 31, 31, 31, 32, 31, 31, 31, 31, 32, 32, 31, 31, 31, 31, 31, 31, 31, 31, 32, 31, 31, 32, 32, 32, 32, 32, 32, 31, 31, 32, 32, 31, 31, 31, 32, 32, 31, 31, 32, 32, 31, 32, 32, 32, 32, 32, 32, 32, 32, 31, 31, 32, 31, 32, 32, 32, 32, 32, 32, 31, 31, 32, 33, 32, 32, 31, 31, 31, 32, 31, 31, 32, 32, 31, 31, 33, 31, 33, 32, 33, 33, 32, 32, 31, 32, 31, 31, 32, 31, 32, 32, 32, 32, 33, 33, 33, 33, 33, 33, 33, 33, 32, 33, 33, 33, 33, 33, 33, 33, 33, 33, 33, 34, 33, 34, 34, 34, 33, 33, 33, 33, 33, 34, 34, 34, 34, 35, 33, 33, 33, 33, 33, 34, 34, 35, 35, 36, 33, 35, 34, 35, 33, 33, 33, 33, 33, 33, 33, 33, 33, 34, 34, 33, 33, 33, 34, 34, 34, 33, 33, 33, 33, 33, 34, 33, 33, 33, 33, 33, 33, 33, 35, 34, 32, 33, 34, 33, 34, 34, 34, 34, 34, 33, 33, 33, 33, 33, 33, 33, 33, 33, 33, 33, 34, 34, 34, 34, 33, 34, 35, 34, 34, 33, 33, 33, 33, 33, 34, 34, 34, 34, 33, 33, 33, 33, 33, 33, 33, 33, 33, 33, 33, 33, 33, 33, 33, 33, 33, 33, 33, 33, 33, 33, 33, 34, 34, 33, 33, 33, 33, 33, 34, 34, 35, 34, 34, 34, 34, 33, 34, 34, 34, 33, 33, 33, 33, 33, 33, 34, 33, 32, 33, 33, 34, 33, 34, 34, 33, 33, 33, 33, 33, 34, 33, 33, 33, 33, 32, 32, 32, 32, 32, 34, 35, 33, 34, 35, 34, 34, 34, 34, 34, 34, 34, 35, 34, 34, 33, 33, 33, 33, 33, 33, 33, 34, 33, 33, 34, 34, 34, 34, 34, 34, 34, 34, 35, 34, 32, 34, 33, 34, 33, 34, 35, 34, 34, 34, 33, 33, 34, 33, 33, 33, 32, 32, 32, 32, 32, 32, 32, 33, 33, 32, 33, 31, 32, 33, 33, 32, 36, 35, 33, 31, 31, 32, 32, 33, 34, 33, 33, 32, 32, 34, 32, 32, 32, 32, 32, 32, 33, 33, 33, 33, 33, 32, 33, 32, 32, 32, 34, 32, 32, 32, 33, 33, 33, 33, 33, 33, 34, 34, 32, 32, 32, 32, 32, 32, 33, 33, 33, 34, 33, 34, 34, 34, 34, 33, 33, 33, 33, 33, 33, 33, 33, 33, 33, 33, 32, 32, 32, 31, 34, 32, 34, 31, 31, 31, 31, 31, 31, 31, 31, 32, 32, 31, 31, 31, 31, 31, 31, 31, 31, 31, 31, 31, 31, 31, 31, 31, 31, 31, 31, 31, 32, 33, 33, 33, 31, 31, 31, 31, 31, 31, 31, 31, 31, 31, 31, 31, 31, 31, 31, 31, 31, 31, 31, 31, 31, 31, 31, 31, 31, 31, 31, 31, 31, 31, 32, 31, 32, 32, 32, 31, 31, 31, 33, 32, 31, 31, 32, 32, 31, 31, 31, 31, 31, 31, 31, 31, 33, 31, 31]
};

// server/src/memberCleanup.ts
import { rmSync } from "fs";
import { resolve as resolve2 } from "path";

// server/src/dbMaintenance.ts
import { existsSync, readdirSync, rmdirSync, unlinkSync } from "fs";
import { resolve } from "path";
function resolveConsoleDataDir(spaceDir) {
  if (process.env.CONSOLE_DATA_DIR)
    return resolve(spaceDir, process.env.CONSOLE_DATA_DIR);
  const exportData = resolve(spaceDir, "../console-export/data");
  if (existsSync(exportData))
    return exportData;
  return resolve(spaceDir, "data");
}
function clipsDir(dataDir) {
  return resolve(dataDir, "clips");
}

// server/src/memberCleanup.ts
async function retryPortraitCleanup(db, spaceDir) {
  const pending = await db.select().from(portraitCleanup).limit(20);
  for (const { memberId } of pending) {
    try {
      const [member] = await db.select({ id: members.id }).from(members).where(eq(members.id, memberId)).limit(1);
      if (member)
        continue;
      rmSync(resolve2(resolveConsoleDataDir(spaceDir), "member-photos", String(memberId)), { recursive: true, force: true });
      await db.delete(portraitCleanup).where(eq(portraitCleanup.memberId, memberId));
    } catch (error) {
      console.error(`Portrait cleanup remains pending for deleted member ${memberId}`, error);
    }
  }
}

// server/src/eventIds.ts
async function allocateEventIds(db, count) {
  if (!Number.isSafeInteger(count) || count < 0 || count > 432000)
    throw new Error("Invalid event allocation size.");
  if (count === 0)
    return [];
  const rows = await db.execute(sql`
    select 'EV-' || nextval('operator_console.event_id_seq')::text as id
    from generate_series(1, ${count})
  `);
  return rows.map((row) => row.id);
}

// server/src/actorReview.ts
var runId = number2().int().positive();
var decision = _enum(["same", "different", "reset"]);
var entry = object({
  id: string2(),
  type: _enum(["take", "return"]),
  status: string2(),
  timeLabel: string2(),
  pts: number2(),
  takeId: number2().int().positive().nullable(),
  label: string2(),
  identity: string2().nullable(),
  time: number2(),
  clip: string2(),
  offset: number2(),
  box: array(number2()).length(4).nullable(),
  similarity: number2().nullable()
});
var review = object({
  id: number2(),
  pickup: string2(),
  returned: string2(),
  decision,
  note: string2(),
  at: number2()
});
async function activity(db, id) {
  const rows = await db.execute(sql`
    select e.id, e.type, e.status, e.time_label, e.member_name, e.pts, e.clip, e.clip_start, e.source, b.payload
    from operator_console.eval_runs r
    join operator_console.live_event_batches b on split_part(b.request_id, ':', 2) = r.run_key
      and b.request_id like 'background:%'
    join operator_console.events e on b.ids_json = json_build_array(e.id)::text
    where r.id = ${id} and e.type in ('take', 'return')`);
  const batches = rows.map((row) => ({ row, meta: JSON.parse(String(row.payload)) }));
  const finalizing = batches.some(({ meta }) => !meta.final && !meta.unmatched);
  const events = batches.filter(({ meta }) => meta.final === true).map(({ row, meta }) => {
    const label = String(row.member_name);
    const [minutes, seconds] = String(row.time_label).split(":").map(Number);
    const time = meta.t ?? minutes * 60 + seconds;
    const take = / \u00B7 Take #(\d+) in this run(?: \u00B7 |$)/.exec(String(row.source));
    return entry.parse({
      id: row.id,
      type: row.type,
      status: row.status,
      timeLabel: row.time_label,
      pts: row.pts,
      takeId: meta.takeId ?? (take ? Number(take[1]) : null),
      label,
      identity: meta.identity ?? /^(P\d+) \u00B7 Track /.exec(label)?.[1] ?? null,
      time,
      clip: row.clip,
      offset: Math.max(0, (meta.actorTime ?? time) - Number(row.clip_start ?? time)),
      box: meta.actorBox ?? null,
      similarity: meta.appearanceSimilarity ?? null
    });
  }).sort((a, b) => a.time - b.time);
  const log = await db.execute(sql`
    select a.* from operator_console.actor_reviews a
    join operator_console.live_event_batches b on b.ids_json = json_build_array(a.pickup_id)::text
      and b.request_id like 'background:%'
    join operator_console.eval_runs r on r.run_key = split_part(b.request_id, ':', 2)
    where r.id = ${id} order by a.id desc`);
  return { events, finalizing, reviews: log.map((row) => review.parse({
    id: row.id,
    pickup: row.pickup_id,
    returned: row.return_id,
    decision: row.decision,
    note: row.note,
    at: Number(row.created_at)
  })) };
}
var actorReviewActions = {
  getRunActivity: defineAction({
    description: "Shows final pickup and return evidence and operator decisions for one run.",
    request: object({ runId }),
    response: object({ events: array(entry), finalizing: boolean3(), reviews: array(review) }),
    async handler(ctx, args) {
      return activity(ctx.db(), args.runId);
    }
  }),
  reviewActorPair: defineAction({
    description: "Record a review of the two actors. Scores and verified members are unchanged.",
    request: object({
      runId,
      pickup: string2(),
      returned: string2(),
      decision,
      note: string2().trim().min(1).max(300),
      revision: number2().int().nonnegative()
    }),
    response: object({ saved: boolean3() }),
    async handler(ctx, args) {
      return ctx.db().transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(842019)`);
        await tx.execute(sql`select id from operator_console.events
          where id in (${args.pickup}, ${args.returned}) order by id for update`);
        const { events, reviews } = await activity(tx, args.runId);
        const pickup = events.find((e) => e.id === args.pickup && e.type === "take");
        const returned = events.find((e) => e.id === args.returned && e.type === "return");
        if (!pickup?.takeId || pickup.takeId !== returned?.takeId || !pickup.clip || !returned.clip || pickup.status !== "pending" || returned.status !== "pending" || events.filter((e) => e.takeId === pickup.takeId).length !== 2)
          throw new Error("Select one pending pickup and its matching return with both clips available.");
        const previous = reviews.find((r) => r.pickup === args.pickup && r.returned === args.returned);
        if ((previous?.id ?? 0) !== args.revision)
          throw new Error("This pair was reviewed elsewhere. Refresh and try again.");
        await tx.execute(sql`insert into operator_console.actor_reviews (pickup_id, return_id, decision, note, created_at)
          values (${args.pickup}, ${args.returned}, ${args.decision}, ${args.note}, ${Date.now()})`);
        return { saved: true };
      });
    }
  })
};

// server/src/analysisBackground.ts
import { createHash } from "crypto";
import { existsSync as existsSync2, linkSync, renameSync, unlinkSync as unlinkSync2 } from "fs";
import { resolve as resolve3 } from "path";

// server/src/analysisSummary.ts
async function analysisSummary(get, path) {
  let response = await get(`${path}?view=summary`);
  if (response && [400, 422].includes(response.status)) {
    await response.body?.cancel().catch(() => {});
    response = await get(path);
  }
  if (!response?.ok)
    return response;
  try {
    const value = await response.json();
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new Error("Invalid report");
    const { frames, sampleCount, ...report } = value;
    if (!Array.isArray(frames))
      throw new Error("Missing frame data");
    const count = sampleCount === undefined ? frames.length : sampleCount;
    if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0)
      throw new Error("Invalid sample count");
    return Response.json({ ...report, sampleCount: count, frames: [] }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Could not read the saved analysis report." }, { status: 502 });
  }
}

// server/src/analysisBackground.ts
var WATCH_INTERVAL = 1000;
var JOB_TIMEOUT = 24 * 60 * 60000;
var RETRY_WINDOW = 2 * 60000;
var LIVE_PROPOSAL_NOTE = " \xB7 Live evidence; run in progress";
var backgroundMetadata = object({
  runKey: string2().uuid(),
  videoName: string2().trim().min(1).max(200)
});
var videoTime = number2().min(0).max(86400);
var reportedActor = object({
  liveKey: string2().min(1).max(256),
  confirmed: literal(true),
  kind: _enum(["TAKE", "RETURN"]),
  trackId: number2().int().nullable(),
  identity: string2().regex(/^P\d+$/).nullable()
});
var eventShape = object({
  liveKey: string2().min(1).max(256),
  kind: _enum(["TAKE", "RETURN", "MISSING"]),
  t: videoTime,
  trackId: number2().int().nullable().optional(),
  slot: number2().int().min(0).max(31).nullable().optional(),
  identity: string2().max(32).nullable().optional(),
  appearanceSimilarity: number2().min(0).max(1).optional(),
  actorTime: videoTime.optional(),
  actorBox: array(number2().min(0).max(1)).length(4).optional(),
  takeId: number2().int().positive().nullable().optional(),
  carryTime: videoTime.nullable().optional(),
  durationSec: number2().min(0).max(86400).nullable().optional(),
  points: number2().int().min(-10).max(10).default(0),
  scored: boolean3().default(false),
  suggestedMemberId: number2().int().positive().nullable().optional(),
  windows: array(object({ start: videoTime, end: videoTime }).refine((w) => w.start < w.end)).min(1).max(2).optional(),
  clip: string2().regex(/^(?:live-[a-f0-9]+|event-\d+)\.mp4$/).optional()
});
var proposalsShape = object({
  status: _enum(["created", "uploading", "running", "stopping", "done", "failed", "cancelled"]),
  events: array(unknown()),
  reportReady: boolean3(),
  error: string2().nullable().optional(),
  recoverable: boolean3().optional()
});
var clipClock = (time) => `${String(Math.floor(time / 60)).padStart(2, "0")}:${String(Math.floor(time % 60)).padStart(2, "0")}`;
function reportArgs(meta, config, report) {
  return {
    runKey: meta.runKey,
    sourceName: `Live Lab \xB7 ${meta.videoName} \xB7 00:00\u2013${clipClock(report.duration)}`.slice(0, 200),
    videoName: meta.videoName,
    rackFull: config.rackFull ?? 32,
    holdSeconds: config.holdSeconds ?? 10,
    graceSeconds: config.graceSeconds ?? 300,
    sampleCount: report.sampleCount ?? report.frames.length,
    durationSec: Math.round(report.duration * 10) / 10,
    rawTransitions: report.rawTransitions,
    heldTransitions: report.heldTransitions,
    scoredPlus: report.scoredPlus,
    scoredMinus: report.scoredMinus,
    inconclusive: report.inconclusiveCount + report.unconfirmedCount,
    pending: report.pendingCount,
    netPoints: report.netPoints,
    events: report.events.map(({ t, kind, label, from, to, durationSec, points, scored, note }) => ({ t, kind, label, from, to, durationSec, points, scored, note }))
  };
}
async function readJson(response) {
  if (!response?.ok) {
    await response?.body?.cancel().catch(() => {});
    throw new Error("Python analysis status could not be read.");
  }
  return response.json();
}
function startBackgroundAnalysis(jobId, meta, config, deps) {
  const state = {
    runId: null,
    savedEvents: 0,
    ...deps.initial?.state,
    saving: true,
    error: null,
    status: "save_pending"
  };
  const job = `/api/video-analysis/jobs/${jobId}`;
  const done = (async () => {
    const now = deps.now ?? Date.now;
    const expires = now() + JOB_TIMEOUT;
    const revisions = new Map(deps.initial?.revisions);
    const wait = deps.wait ?? Bun.sleep;
    let checkpointJson = "";
    const checkpoint = async () => {
      const value = { state: { ...state }, revisions: [...revisions.entries()] };
      const json = JSON.stringify(value);
      if (json === checkpointJson)
        return;
      await deps.checkpoint?.(value);
      checkpointJson = json;
    };
    let terminalAt;
    let unavailableSince;
    try {
      await checkpoint();
      while (now() < expires) {
        deps.signal?.throwIfAborted();
        let snapshot;
        try {
          const response = await deps.get(`${job}/proposals`);
          if (response?.status === 404) {
            await response.body?.cancel().catch(() => {});
            await deps.finishEvents(new Set);
            state.error = "The analysis artifacts are unavailable. Previously saved events remain available for review.";
            return;
          }
          snapshot = proposalsShape.parse(await readJson(response));
          unavailableSince = undefined;
        } catch {
          deps.signal?.throwIfAborted();
          unavailableSince ??= now();
          if (now() - unavailableSince >= RETRY_WINDOW)
            throw new Error("Background analysis status could not be read. Retry saving after the service reconnects.");
          await wait(WATCH_INTERVAL);
          continue;
        }
        const final = snapshot.status === "done";
        const terminal = final || snapshot.status === "failed" || snapshot.status === "cancelled";
        if (terminal)
          terminalAt ??= now();
        let failure = null;
        const finalKeys = new Set;
        for (const item of snapshot.events) {
          const parsed = eventShape.safeParse(item);
          if (!parsed.success) {
            failure = "A proposed event was invalid and could not be saved.";
            continue;
          }
          const event = parsed.data;
          finalKeys.add(event.liveKey);
          if (!event.windows || !event.clip) {
            if (final)
              failure = "Some final events have no playable evidence clip. Retry evidence generation before saving those events.";
            continue;
          }
          if (!final && (snapshot.status !== "running" || event.kind === "MISSING"))
            continue;
          const revision = `${snapshot.status}:${event.clip}`;
          if (revisions.get(event.liveKey) === revision)
            continue;
          try {
            state.status = "saving";
            await checkpoint();
            const clip = await deps.get(`${job}/clips/${event.clip}`);
            if (!clip?.ok) {
              await clip?.body?.cancel().catch(() => {});
              throw new Error("The event clip could not be fetched.");
            }
            await deps.saveEvent(event, clip, final);
            revisions.set(event.liveKey, revision);
            state.savedEvents = revisions.size;
            await checkpoint();
          } catch (error) {
            console.error(`Could not save background event for job ${jobId}`, error);
            failure = "Some event clips could not be saved.";
          }
        }
        if (state.runId == null && (snapshot.reportReady || final)) {
          try {
            state.status = "saving";
            await checkpoint();
            const read = (path) => analysisSummary(deps.get, `${job}/${path}`).then(readJson);
            const report = snapshot.reportReady ? await read("report").catch((error) => {
              if (final)
                return read("result");
              throw error;
            }) : await read("result");
            if (!terminal && deps.publishActors) {
              const actors = report.events.flatMap((event) => {
                const parsed = reportedActor.safeParse(event);
                return parsed.success ? [parsed.data] : [];
              });
              if (actors.length)
                await deps.publishActors(actors).catch((error) => console.error("Could not display report identities before clip finalization", error));
            }
            state.runId = await deps.saveReport(reportArgs(meta, config, report));
            await checkpoint();
          } catch (error) {
            console.error(`Could not save background report for job ${jobId}`, error);
            failure ??= "The analysis report could not be saved.";
          }
        }
        const finalRetryExpired = terminalAt !== undefined && now() - terminalAt >= RETRY_WINDOW;
        if (terminal && (!final || !failure || finalRetryExpired)) {
          try {
            await deps.finishEvents(final ? finalKeys : new Set);
          } catch (error) {
            console.error(`Could not reconcile background events for job ${jobId}`, error);
            failure ??= "The background events could not be finalized.";
          }
        }
        state.error = failure;
        state.status = failure ? "retryable_error" : terminal ? "saving" : "save_pending";
        await checkpoint();
        if (terminal && (!failure || finalRetryExpired)) {
          if (snapshot.status === "failed") {
            state.error = snapshot.error ?? (snapshot.recoverable ? "Analysis was interrupted. Retry inference from the retained video; previously saved evidence remains available." : "Analysis failed. Previously saved evidence remains available for review.");
          }
          return;
        }
        await wait(WATCH_INTERVAL);
      }
      throw new Error("The background save expired.");
    } catch (error) {
      if (deps.signal?.aborted)
        return;
      state.error = error instanceof Error ? error.message : "The background save failed.";
      try {
        await deps.finishEvents(new Set);
      } catch (finalizeError) {
        console.error(`Could not clear provisional state for job ${jobId}`, finalizeError);
      }
    } finally {
      state.saving = false;
      state.status = state.error ? "retryable_error" : "saved";
      if (!deps.signal?.aborted) {
        try {
          await checkpoint();
        } catch (error) {
          state.status = "retryable_error";
          state.error = "Could not persist the background save checkpoint. Retry after storage recovers.";
          console.error(`Could not persist background state for job ${jobId}`, error);
        }
      }
    }
  })();
  return { state, done };
}
function remove(path) {
  if (path)
    try {
      unlinkSync2(path);
    } catch {}
}
var batchPrefix = (runKey) => `background:${runKey}:`;
var batchKey = (runKey, eventKey) => batchPrefix(runKey) + createHash("sha256").update(eventKey).digest("hex");
function actorLabel(event) {
  return event.trackId == null ? "Person needs review \xB7 Live Lab" : `${event.identity ? event.identity + " \xB7 " : ""}Track ${event.trackId} \xB7 Live Lab`;
}
async function publishReportActors(db, meta, actors) {
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(842019)`);
    const labels = actors.map((actor) => sql`(${batchKey(meta.runKey, actor.liveKey)}, ${actorLabel(actor)}, ${actor.kind.toLowerCase()})`);
    if (!labels.length)
      return;
    await tx.execute(sql`
      update operator_console.events e set member_name = a.label
      from operator_console.live_event_batches b
      join (values ${sql.join(labels, sql`, `)}) a(request_id, label, kind) on b.request_id = a.request_id
      where b.ids_json = json_build_array(e.id)::text and e.type = a.kind
        and e.status = 'pending' and e.verified_member_id is null
        and right(e.source, ${LIVE_PROPOSAL_NOTE.length}) = ${LIVE_PROPOSAL_NOTE}
        and b.payload::jsonb->>'final' = 'false'`);
  });
}
async function storeBackgroundEvent(db, clips, limit, meta, event, response, final) {
  const length = Number(response.headers.get("content-length"));
  if (!Number.isSafeInteger(length) || length < 12 || length > limit) {
    await response.body?.cancel().catch(() => {});
    throw new Error("The clip did not declare a usable size.");
  }
  if (!event.clip || !event.windows?.length)
    throw new Error("No source video is attached to this proposal.");
  const windows = event.windows;
  const stage = resolve3(clips, `.${crypto.randomUUID()}.upload`);
  let path;
  let backup;
  let moved = false;
  try {
    if (await Bun.write(stage, response) !== length)
      throw new Error("The event video transfer was incomplete.");
    const signature = new Uint8Array(await Bun.file(stage).slice(4, 8).arrayBuffer());
    if (String.fromCharCode(...signature) !== "ftyp")
      throw new Error("The analysis clip is not an MP4.");
    await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(842019)`);
      const requestId = batchKey(meta.runKey, event.liveKey);
      const [batch] = await tx.select().from(liveEventBatches).where(eq(liveEventBatches.requestId, requestId)).limit(1);
      const memberName = actorLabel(event);
      let id;
      let prior;
      if (batch) {
        [id] = JSON.parse(batch.idsJson);
        [prior] = await tx.select().from(events).where(eq(events.id, id)).for("update");
        if (!prior || prior.status !== "pending" || prior.verifiedMemberId !== null)
          return;
        const previous = JSON.parse(batch.payload);
        if (previous.final && !final)
          return;
        if (previous.final && previous.clip === event.clip && prior.memberName !== memberName) {
          await tx.update(events).set({ memberName }).where(eq(events.id, id));
        }
        if (previous.final || previous.clip === event.clip && !final) {
          const actual = Bun.file(resolve3(clips, `${id}.mp4`));
          if (await actual.exists() && actual.size > 0)
            return;
        }
      } else {
        id = (await allocateEventIds(tx, 1))[0];
      }
      const filename = `${id}.mp4`;
      path = resolve3(clips, filename);
      if (existsSync2(path)) {
        backup = `${stage}.old`;
        linkSync(path, backup);
      }
      renameSync(stage, path);
      moved = true;
      const type = event.kind === "TAKE" ? "take" : event.kind === "RETURN" ? "return" : "missing";
      const points = final && event.kind !== "TAKE" && event.scored ? event.points : 0;
      const update = {
        memberName,
        timeLabel: clipClock(event.t),
        equip: `dumbbell \xB7 CAM 04 \xB7 Slot ${event.slot != null ? event.slot + 1 : "unknown"}`,
        pts: points,
        type,
        dur: event.durationSec != null ? `${Math.floor(event.durationSec / 60)} min ${String(Math.floor(event.durationSec % 60)).padStart(2, "0")} s` : "Awaiting return",
        clip: filename,
        clipStart: windows[0].start,
        clipEnd: windows[windows.length - 1].end,
        source: `Live Lab output, pending frame verification \xB7 ${meta.videoName}${event.takeId ? ` \xB7 Take #${event.takeId} in this run` : ""} \xB7 Source excerpts ${windows.map((w) => `${clipClock(w.start)}\u2013${clipClock(w.end)}`).join(", ")}${!final ? LIVE_PROPOSAL_NOTE : ""}`
      };
      const payload = JSON.stringify({
        videoName: meta.videoName,
        liveKey: event.liveKey,
        clip: event.clip,
        final,
        takeId: event.takeId,
        trackId: event.trackId,
        identity: event.identity,
        t: event.t,
        actorBox: event.actorBox,
        actorTime: event.actorTime,
        appearanceSimilarity: event.appearanceSimilarity,
        events: [{ windows, clipStart: update.clipStart, clipEnd: update.clipEnd }]
      });
      const candidate = final && event.trackId != null && event.suggestedMemberId != null ? (await tx.select().from(members).where(and(eq(members.id, event.suggestedMemberId), eq(members.faceEnrolled, true), eq(members.trackAcross, true), eq(members.scoringEnabled, true))).for("share"))[0] : undefined;
      const suggestedMemberId = candidate && (candidate.photoFront || candidate.photoRight || candidate.photoLeft) ? candidate.id : null;
      if (prior) {
        await tx.update(events).set({ ...update, suggestedMemberId }).where(eq(events.id, id));
        await tx.update(liveEventBatches).set({ payload }).where(eq(liveEventBatches.requestId, requestId));
      } else {
        await tx.insert(events).values({
          ...update,
          id,
          suggestedMemberId,
          status: "pending",
          conf: 0,
          img: "",
          zone: "Dumbbell Rack Area"
        });
        await tx.insert(liveEventBatches).values({ requestId, payload, idsJson: JSON.stringify([id]) });
      }
    });
  } catch (error) {
    if (moved && path) {
      if (backup) {
        renameSync(backup, path);
        backup = undefined;
      } else
        remove(path);
    }
    throw error;
  } finally {
    remove(stage);
    remove(backup);
  }
}
async function finishBackgroundEvents(db, meta, finalKeys) {
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(842019)`);
    const prefix = batchPrefix(meta.runKey);
    const batches = await tx.select().from(liveEventBatches).where(sql`left(${liveEventBatches.requestId}, ${prefix.length}) = ${prefix}`);
    for (const batch of batches) {
      const payload = JSON.parse(batch.payload);
      if (payload.final || payload.unmatched)
        continue;
      const [id] = JSON.parse(batch.idsJson);
      const note = finalKeys.has(payload.liveKey) ? " \xB7 Only the initial source excerpt was saved; review before scoring" : " \xB7 Live proposal needs review; final confirmation is unavailable";
      await tx.update(events).set({
        pts: 0,
        source: sql`replace(${events.source}, ${LIVE_PROPOSAL_NOTE}, ${note})`
      }).where(and(eq(events.id, id), eq(events.status, "pending")));
      await tx.update(liveEventBatches).set({ payload: JSON.stringify({ ...payload, unmatched: true }) }).where(eq(liveEventBatches.requestId, batch.requestId));
    }
  });
}

// server/src/actions.ts
var settingsShape = object({
  graceSeconds: number2(),
  holdSeconds: number2(),
  rackFull: number2(),
  confidence: number2(),
  ptsPlus: number2(),
  ptsMinus: number2(),
  borrowWindowSeconds: number2(),
  digestTime: string2(),
  digestEmail: string2(),
  scoringMode: string2(),
  ledShowMisses: boolean3().default(false)
});
var memberShape = object({
  id: number2(),
  name: string2(),
  tier: string2(),
  color: string2(),
  pts: number2(),
  returns: number2(),
  missed: number2(),
  recoveries: number2(),
  rate: number2(),
  phone: string2(),
  email: string2(),
  memberSince: string2(),
  zone: string2(),
  faceEnrolled: boolean3(),
  photoFront: string2(),
  photoRight: string2(),
  photoLeft: string2(),
  trackAcross: boolean3(),
  scoringEnabled: boolean3(),
  showOnLed: boolean3()
});
var eventShape2 = object({
  id: string2(),
  timeLabel: string2(),
  verifiedMemberId: number2().nullable(),
  suggestedMemberId: number2().nullable(),
  memberName: string2(),
  zone: string2(),
  equip: string2(),
  type: _enum(["take", "return", "missing", "restored"]),
  status: _enum(["pending", "confirmed", "escalated"]),
  pts: number2(),
  conf: number2(),
  dur: string2(),
  img: string2(),
  clip: string2(),
  clipStart: number2().nullable(),
  clipEnd: number2().nullable(),
  source: string2()
});
var dailyShape = object({
  dateLabel: string2(),
  events: number2(),
  plus: number2(),
  minus: number2(),
  rate: number2(),
  status: string2()
});
var evalEventShape = object({
  t: number2(),
  kind: _enum(["return", "missing", "inconclusive", "pending"]),
  label: string2(),
  from: number2(),
  to: number2(),
  durationSec: number2().nullable(),
  points: number2(),
  scored: boolean3(),
  note: string2()
});
var evalRunSummaryShape = object({
  id: number2(),
  sourceName: string2(),
  videoName: string2(),
  rackFull: number2(),
  holdSeconds: number2(),
  graceSeconds: number2(),
  sampleCount: number2(),
  scoredPlus: number2(),
  scoredMinus: number2(),
  inconclusive: number2(),
  pending: number2(),
  netPoints: number2(),
  pushed: boolean3(),
  createdAt: string2()
});
function formatDayLabel(key) {
  const parts = key.split("-").map(Number);
  const y = parts[0] ?? 0;
  const m = parts[1] ?? 1;
  const day = parts[2] ?? 1;
  return new Date(y, m - 1, day).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric"
  });
}
function dayStatusLabel(events2, plus, minus) {
  const scored = plus + minus;
  if (events2 <= 0)
    return "Quiet";
  if (events2 >= 180)
    return "Busy";
  if (scored && plus / scored >= 0.78)
    return "Peak day";
  if (events2 <= 145)
    return "Quiet";
  return "Normal";
}
function buildDailyRollup(rows) {
  return rows.map((bucket) => {
    const scored = bucket.plus + bucket.minus;
    return {
      dateLabel: formatDayLabel(bucket.day),
      events: bucket.events,
      plus: bucket.plus,
      minus: bucket.minus,
      rate: scored ? Math.round(1000 * bucket.plus / scored) / 10 : 0,
      status: dayStatusLabel(bucket.events, bucket.plus, bucket.minus)
    };
  });
}
function eventView(e) {
  return {
    id: e.id,
    timeLabel: e.timeLabel,
    verifiedMemberId: e.verifiedMemberId ?? null,
    suggestedMemberId: e.suggestedMemberId ?? null,
    memberName: e.memberName,
    zone: e.zone,
    equip: e.equip,
    type: e.type,
    status: e.status,
    pts: e.pts,
    conf: e.conf,
    dur: e.dur,
    img: e.img,
    clip: e.clip ?? "",
    clipStart: e.clipStart ?? null,
    clipEnd: e.clipEnd ?? null,
    source: e.source
  };
}
var ledgerSummary = object({
  total: number2(),
  plus: number2(),
  minus: number2(),
  pending: number2(),
  escalated: number2(),
  zones: array(object({ name: string2(), events: number2(), open: number2(), pct: number2() }))
});
var stateResponse = object({
  seeded: boolean3(),
  settings: settingsShape.nullable(),
  members: array(memberShape),
  events: array(eventShape2),
  ledger: ledgerSummary,
  daily: array(dailyShape),
  evalRuns: array(evalRunSummaryShape)
});
var okResponse = object({ ok: literal(true) });
async function loadState(ctx, compact) {
  const db = ctx.db();
  const eventsQuery = db.select().from(events).orderBy(desc(events.createdAt), desc(events.id)).$dynamic();
  if (compact)
    eventsQuery.limit(24);
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const day = sql`to_char(timezone(${timezone}, to_timestamp(${events.createdAt} / 1000.0)), 'YYYY-MM-DD')`;
  const [sRows, mRows, eRows, rollupRows, rRows, zoneRows] = await Promise.all([
    db.select().from(settings),
    db.select().from(members).orderBy(desc(members.pts)),
    eventsQuery,
    db.select({
      day,
      events: count(),
      plus: sql`count(*) filter (where ${events.status} = 'confirmed' and ${events.pts} > 0)`.mapWith(Number),
      minus: sql`count(*) filter (where ${events.status} = 'confirmed' and ${events.pts} < 0)`.mapWith(Number)
    }).from(events).groupBy(sql`1`).orderBy(sql`1 desc`),
    db.select().from(evalRuns).orderBy(desc(evalRuns.id)).limit(12),
    db.select({
      name: events.zone,
      total: count(),
      plus: sql`count(case when ${events.pts} > 0 and ${events.status} = 'confirmed' then 1 end)`.mapWith(Number),
      minus: sql`count(case when ${events.pts} < 0 and ${events.status} = 'confirmed' then 1 end)`.mapWith(Number),
      pending: sql`count(case when ${events.status} = 'pending' then 1 end)`.mapWith(Number),
      escalated: sql`count(case when ${events.status} = 'escalated' then 1 end)`.mapWith(Number)
    }).from(events).groupBy(events.zone)
  ]);
  const s = sRows[0];
  return {
    seeded: !!s,
    settings: s ? {
      graceSeconds: s.graceSeconds,
      holdSeconds: s.holdSeconds,
      rackFull: s.rackFull,
      confidence: s.confidence,
      ptsPlus: s.ptsPlus,
      ptsMinus: s.ptsMinus,
      borrowWindowSeconds: s.borrowWindowSeconds,
      digestTime: s.digestTime,
      digestEmail: s.digestEmail,
      scoringMode: s.scoringMode,
      ledShowMisses: s.ledShowMisses
    } : null,
    members: mRows.map((m) => ({
      id: m.id,
      name: m.name,
      tier: m.tier,
      color: m.color,
      pts: m.pts,
      returns: m.returns,
      missed: m.missed,
      recoveries: m.recoveries,
      rate: m.rate,
      phone: m.phone,
      email: m.email,
      memberSince: m.memberSince,
      zone: m.zone,
      faceEnrolled: m.faceEnrolled,
      photoFront: m.photoFront,
      photoRight: m.photoRight,
      photoLeft: m.photoLeft,
      trackAcross: m.trackAcross,
      scoringEnabled: m.scoringEnabled,
      showOnLed: m.showOnLed
    })),
    events: eRows.map(eventView),
    ledger: {
      total: zoneRows.reduce((sum, row) => sum + row.total, 0),
      plus: zoneRows.reduce((sum, row) => sum + row.plus, 0),
      minus: zoneRows.reduce((sum, row) => sum + row.minus, 0),
      pending: zoneRows.reduce((sum, row) => sum + row.pending, 0),
      escalated: zoneRows.reduce((sum, row) => sum + row.escalated, 0),
      zones: zoneRows.map((row) => ({
        name: row.name,
        events: row.total,
        open: row.pending + row.escalated,
        pct: row.plus + row.minus ? 100 * row.plus / (row.plus + row.minus) : 0
      }))
    },
    daily: buildDailyRollup(rollupRows),
    evalRuns: rRows.map((r) => ({
      id: r.id,
      sourceName: r.sourceName,
      videoName: r.videoName,
      rackFull: r.rackFull,
      holdSeconds: r.holdSeconds,
      graceSeconds: r.graceSeconds,
      sampleCount: r.sampleCount,
      scoredPlus: r.scoredPlus,
      scoredMinus: r.scoredMinus,
      inconclusive: r.inconclusive,
      pending: r.pending,
      netPoints: r.netPoints,
      pushed: r.pushed,
      createdAt: r.createdAt.toISOString()
    }))
  };
}
var MEMBER_COLORS = [
  "#1e4fe0",
  "#0e9594",
  "#7c5cd6",
  "#e07b1e",
  "#0da678",
  "#c2497c",
  "#4a6fa5",
  "#8a6d1e",
  "#5b8c5a",
  "#a5542e"
];
var Actions = {
  ...actorReviewActions,
  getState: defineAction({
    description: "Loads console settings, members, history, ledger summary and recent runs.",
    request: object({ compact: boolean3().default(false) }),
    response: stateResponse,
    async handler(ctx, args) {
      return loadState(ctx, args.compact);
    }
  }),
  listEvents: defineAction({
    description: "Searches the entire event ledger and returns a page.",
    request: object({
      offset: number2().int().min(0).default(0),
      limit: number2().int().min(1).max(200).default(50),
      search: string2().trim().max(160).default(""),
      runId: number2().int().positive().optional(),
      type: eventShape2.shape.type.optional(),
      status: eventShape2.shape.status.optional()
    }),
    response: object({ events: array(eventShape2.extend({ runId: number2().nullable() })), matched: number2() }),
    async handler(ctx, args) {
      const db = ctx.db();
      const e = events;
      const batch = liveEventBatches;
      const run = evalRuns;
      const batchMatch = sql`${batch.requestId} like 'background:%' and ${batch.idsJson} = json_build_array(${e.id})::text`;
      const runMatch = eq(run.runKey, sql`split_part(${batch.requestId}, ':', 2)`);
      const token = /^(p|t|track\s*)([0-9]+)$/i.exec(args.search);
      const label = token && (token[1].toLowerCase() === "p" ? "P" : "Track ") + token[2];
      const where = and(args.runId ? eq(run.id, args.runId) : undefined, args.type ? eq(e.type, args.type) : undefined, args.status ? eq(e.status, args.status) : undefined, label ? sql`lower(${label}) = any(string_to_array(lower(${e.memberName}), ' \u00B7 '))` : args.search ? sql`strpos(lower(${e.memberName} || ' ' || ${e.equip} || ' ' || ${e.zone} || ' ' || ${e.id}), ${args.search.toLowerCase()}) > 0` : undefined);
      const totals = db.select({ value: count() }).from(e);
      const matched = (await (args.runId ? totals.innerJoin(batch, batchMatch).innerJoin(run, runMatch) : totals).where(where))[0]?.value ?? 0;
      const rows = await db.select({ event: e, runId: run.id }).from(e).leftJoin(batch, batchMatch).leftJoin(run, runMatch).where(where).orderBy(desc(e.createdAt), desc(e.id)).limit(args.limit).offset(args.offset);
      return { events: rows.map(({ event, runId }) => ({ ...eventView(event), runId })), matched };
    }
  }),
  getEventClipSource: defineAction({
    description: "Returns the original source and recorded evidence windows for an existing Lab event.",
    request: object({ eventId: string2().regex(/^EV-\d+$/) }),
    response: object({
      videoName: string2(),
      windows: array(object({ start: number2(), end: number2() })).min(1).max(2)
    }),
    async handler(ctx, args) {
      const db = ctx.db();
      const [event] = await db.select().from(events).where(eq(events.id, args.eventId)).limit(1);
      if (!event)
        throw new Error("Event was not found.");
      const batches = await db.select().from(liveEventBatches).where(sql`${liveEventBatches.idsJson}::jsonb @> ${JSON.stringify([args.eventId])}::jsonb`).limit(1);
      for (const batch of batches) {
        const ids = JSON.parse(batch.idsJson);
        const index = ids.indexOf(args.eventId);
        if (index < 0)
          continue;
        const payload = object({ videoName: string2().min(1), events: array(object({
          windows: array(object({ start: number2(), end: number2() })).min(1).max(2).optional(),
          clipStart: number2().optional(),
          clipEnd: number2().optional()
        })) }).parse(JSON.parse(batch.payload));
        const saved = payload.events[index];
        const start = saved?.clipStart ?? event.clipStart;
        const end = saved?.clipEnd ?? event.clipEnd;
        const windows = saved?.windows ?? (start != null && end != null ? [{ start, end }] : []);
        if (!windows.length || windows.some((w) => w.start < 0 || w.end <= w.start || w.end > 86400)) {
          throw new Error("The saved event has no usable source interval.");
        }
        return { videoName: payload.videoName, windows };
      }
      const legacyName = /^Live Lab output, pending frame verification \u00B7 (.+?)(?: \u00B7 Take #| \u00B7 carrying | \u00B7 Source excerpts | \u00B7 Matching pickup unresolved|$)/.exec(event.source)?.[1];
      if (legacyName && event.clipStart != null && event.clipEnd != null && event.clipStart >= 0 && event.clipEnd > event.clipStart) {
        return { videoName: legacyName, windows: [{ start: event.clipStart, end: event.clipEnd }] };
      }
      throw new Error("The original video reference is unavailable for this event.");
    }
  }),
  seedConsole: defineAction({
    description: "Initializes the console rules without adding sample data. No-op when data already exists.",
    request: object({}),
    response: object({ seeded: boolean3() }),
    async handler(ctx) {
      const db = ctx.db();
      const existing = await db.select().from(settings);
      if (existing.length > 0) {
        return { seeded: false };
      }
      const now = Date.now();
      await db.insert(settings).values({
        id: 1,
        graceSeconds: 300,
        holdSeconds: 10,
        rackFull: 32,
        confidence: 0.25,
        ptsPlus: 1,
        ptsMinus: -1,
        borrowWindowSeconds: 300,
        digestTime: "06:00",
        digestEmail: "ops@apexfitness.com",
        scoringMode: "Incentive-Only",
        updatedAt: new Date(now)
      }).onConflictDoNothing({ target: settings.id });
      ctx.invalidateQueries();
      return { seeded: true };
    }
  }),
  saveSettings: defineAction({
    description: "Saves the equipment rules and policies; the Evaluation page uses these same values as its run defaults.",
    request: settingsShape.extend({
      graceSeconds: number2().int().min(10).max(900),
      holdSeconds: number2().int().min(0).max(60),
      rackFull: number2().int().min(1).max(200),
      confidence: number2().min(0.01).max(1),
      ptsPlus: literal(1),
      ptsMinus: literal(-1),
      borrowWindowSeconds: number2().int().min(10).max(86400),
      digestTime: string2().trim().max(5),
      digestEmail: string2().trim().max(120),
      scoringMode: string2().trim().max(40)
    }),
    response: okResponse,
    async handler(ctx, args) {
      const db = ctx.db();
      await db.insert(settings).values({ id: 1, ...args, updatedAt: new Date }).onConflictDoUpdate({
        target: settings.id,
        set: { ...args, updatedAt: new Date }
      });
      ctx.invalidateQueries();
      return { ok: true };
    }
  }),
  addMember: defineAction({
    description: "Enrolls a new gym member for compliance scoring; they start at 0 points and appear on the LED leaderboard.",
    request: object({
      name: string2().trim().min(1).max(80),
      tier: _enum(["Standard", "Premium", "Student", "Off-Peak"]),
      phone: string2().trim().max(30).default(""),
      email: string2().trim().max(120).default(""),
      memberSince: string2().trim().max(10).default(""),
      zone: _enum([
        "Dumbbell Rack Area",
        "Barbell & Plate Area",
        "Leg Press & Cable Area"
      ]),
      faceEnrolled: boolean3().default(true),
      trackAcross: boolean3().default(true),
      scoringEnabled: boolean3().default(true),
      showOnLed: boolean3().default(true)
    }),
    response: object({ id: number2(), name: string2() }),
    async handler(ctx, args) {
      const db = ctx.db();
      const countRows = await db.select({ id: members.id }).from(members);
      const color = MEMBER_COLORS[countRows.length % MEMBER_COLORS.length] ?? "#68779a";
      const inserted = await db.insert(members).values({ ...args, faceEnrolled: false, color, pts: 0, returns: 0, missed: 0, recoveries: 0, rate: 0 }).returning({ id: members.id });
      const row = inserted[0];
      if (!row)
        throw new Error("addMember: insert returned no rows");
      ctx.invalidateQueries();
      return { id: row.id, name: args.name };
    }
  }),
  setMemberRecognition: defineAction({
    description: "Updates whether a member's enrolled portraits can suggest an identity across visits.",
    request: object({ id: number2().int().positive(), enabled: boolean3() }),
    response: okResponse,
    async handler(ctx, { id, enabled }) {
      const db = ctx.db();
      await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(842019)`);
        const [member] = await tx.update(members).set({ trackAcross: enabled }).where(eq(members.id, id)).returning({ id: members.id });
        if (!member)
          throw new Error("Member not found.");
        if (!enabled) {
          await tx.update(events).set({ suggestedMemberId: null }).where(and(eq(events.suggestedMemberId, id), eq(events.status, "pending")));
        }
      });
      ctx.invalidateQueries();
      return { ok: true };
    }
  }),
  deleteMember: defineAction({
    description: "Removes a member from scoring and deletes their stored portraits. Past events keep the member name but no longer link to this profile.",
    request: object({ id: number2().int().positive() }),
    response: object({ ok: literal(true), id: number2() }),
    async handler(ctx, { id }) {
      const db = ctx.db();
      await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(842019)`);
        const [member] = await tx.delete(members).where(eq(members.id, id)).returning({ id: members.id });
        if (member)
          await tx.insert(portraitCleanup).values({ memberId: id }).onConflictDoNothing();
      });
      await retryPortraitCleanup(db, ctx.spaceDir).catch((error) => console.error("Portrait cleanup will retry", error));
      ctx.invalidateQueries();
      return { ok: true, id };
    }
  }),
  setEventStatus: defineAction({
    description: "Confirms or escalates a compliance event; the change is reflected on the Dashboard, Events page and audit ledger.",
    request: object({
      eventId: string2().min(1).max(20),
      memberId: number2().int().positive().optional(),
      status: _enum(["pending", "confirmed", "escalated"])
    }),
    response: okResponse,
    async handler(ctx, args) {
      const db = ctx.db();
      await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(842019)`);
        const [event] = await tx.select().from(events).where(eq(events.id, args.eventId)).limit(1).for("update");
        if (!event)
          throw new Error("Event was not found.");
        if (event.status === args.status)
          return;
        const confirm = args.status === "confirmed";
        if (confirm && event.status !== "pending") {
          throw new Error("This event was already reviewed. Refresh the Event Log.");
        }
        if (confirm && event.source.endsWith(LIVE_PROPOSAL_NOTE)) {
          throw new Error("The clip is available, but confirmation needs the completed analysis.");
        }
        if (confirm && event.source.startsWith("Live Lab") && !event.clip) {
          throw new Error("Review the saved video before confirming.");
        }
        const memberId = confirm ? args.memberId ?? event.verifiedMemberId : event.verifiedMemberId;
        const needsVerifiedMember = confirm && event.source.startsWith("Live Lab") && event.pts !== 0;
        if (needsVerifiedMember && !memberId) {
          throw new Error("Select the member you verified on the footage, or escalate for review.");
        }
        const ledgerPts = event.pts;
        let verifiedName;
        if (memberId && (confirm || event.status === "confirmed")) {
          const [member] = await tx.select().from(members).where(eq(members.id, memberId)).limit(1).for("update");
          if (!member || confirm && !member.scoringEnabled)
            throw new Error("This member is unavailable for scoring.");
          if (confirm)
            verifiedName = member.name;
          const direction = confirm ? 1 : -1;
          const returns = member.returns + (ledgerPts > 0 ? direction : 0);
          const missed = member.missed + (ledgerPts < 0 ? direction : 0);
          await tx.update(members).set({
            pts: member.pts + direction * ledgerPts,
            returns,
            missed,
            rate: returns + missed ? Math.round(100 * returns / (returns + missed)) : 0
          }).where(eq(members.id, memberId));
        }
        const [changed] = await tx.update(events).set({
          status: args.status,
          verifiedMemberId: memberId,
          memberName: verifiedName
        }).where(and(eq(events.id, args.eventId), eq(events.status, event.status))).returning({ id: events.id });
        if (!changed)
          throw new Error("This event was updated elsewhere. Refresh the Event Log.");
      });
      ctx.invalidateQueries();
      return { ok: true };
    }
  }),
  getEvalSamples: defineAction({
    description: "Returns a built-in CAM 04 test segment of real per-frame detector output: 'verified' (fixed pipeline run, 3 Nov, minutes 23\u201324) or 'long' (the busy 6-minute stretch, minutes 20\u201326, pre-fix detector output).",
    request: object({
      segment: _enum(["verified", "long"]).default("verified")
    }),
    response: object({
      name: string2(),
      clipStartSec: number2(),
      sampleFps: number2(),
      samples: array(object({ t: number2(), c: number2() })),
      raw: array(number2())
    }),
    async handler(_ctx, args) {
      const seg = args.segment === "long" ? LONG_SEGMENT : VERIFIED_SEGMENT;
      return {
        name: seg.name,
        clipStartSec: seg.clipStartSec,
        sampleFps: seg.sampleFps,
        samples: seg.samples,
        raw: seg.raw
      };
    }
  }),
  runEvaluation: defineAction({
    description: "Runs the fixed scoring engine (clamp, flicker hold, grace scoring) server-side over a per-frame rack-count series and stores the run.",
    request: object({
      sourceName: string2().trim().min(1).max(200),
      videoName: string2().trim().max(200).default(""),
      samples: array(object({ t: number2().min(0), c: number2().int().min(0).max(500) })).min(2).max(20000),
      rawCounts: array(number2().int().min(0).max(500)).max(20000).optional(),
      rackFull: number2().int().min(1).max(200),
      holdSeconds: number2().min(0).max(60),
      graceSeconds: number2().int().min(10).max(900),
      ptsPlus: literal(1),
      ptsMinus: literal(-1)
    }),
    response: object({
      runId: number2(),
      events: array(evalEventShape),
      held: array(object({ t: number2(), c: number2() })),
      log: array(string2()),
      rawTransitions: number2(),
      heldTransitions: number2(),
      suppressed: number2(),
      clamped: number2(),
      scoredPlus: number2(),
      scoredMinus: number2(),
      inconclusive: number2(),
      pending: number2(),
      netPoints: number2()
    }),
    async handler(ctx, args) {
      const db = ctx.db();
      const result = runEngine(args.samples, {
        rackFull: args.rackFull,
        holdSeconds: args.holdSeconds,
        graceSeconds: args.graceSeconds,
        ptsPlus: args.ptsPlus,
        ptsMinus: args.ptsMinus
      });
      let rawTransitions = result.rawTransitions;
      if (args.rawCounts && args.rawCounts.length === args.samples.length) {
        rawTransitions = 0;
        for (let i = 1;i < args.rawCounts.length; i++) {
          if (args.rawCounts[i] !== args.rawCounts[i - 1])
            rawTransitions += 1;
        }
      }
      const suppressed = Math.max(0, rawTransitions - result.heldTransitions);
      const log = result.log.map((line) => line.startsWith("Hold filter") ? `Hold filter (${args.holdSeconds}s): ${rawTransitions} raw level change(s) \u2192 ${result.heldTransitions} held transition(s); ${suppressed} flicker change(s) suppressed.` : line);
      const firstT = args.samples[0]?.t ?? 0;
      const lastT = args.samples[args.samples.length - 1]?.t ?? firstT;
      const inserted = await db.insert(evalRuns).values({
        sourceName: args.sourceName,
        videoName: args.videoName,
        rackFull: args.rackFull,
        holdSeconds: args.holdSeconds,
        graceSeconds: args.graceSeconds,
        sampleCount: args.samples.length,
        durationSec: Math.round((lastT - firstT) * 10) / 10,
        rawTransitions,
        heldTransitions: result.heldTransitions,
        suppressed,
        clamped: result.clamped,
        scoredPlus: result.scoredPlus,
        scoredMinus: result.scoredMinus,
        inconclusive: result.inconclusive,
        pending: result.pending,
        netPoints: result.netPoints,
        eventsJson: JSON.stringify(result.events),
        pushed: false
      }).returning({ id: evalRuns.id });
      const row = inserted[0];
      if (!row)
        throw new Error("runEvaluation: insert returned no rows");
      ctx.invalidateQueries();
      return {
        runId: row.id,
        events: result.events,
        held: result.held,
        log,
        rawTransitions,
        heldTransitions: result.heldTransitions,
        suppressed,
        clamped: result.clamped,
        scoredPlus: result.scoredPlus,
        scoredMinus: result.scoredMinus,
        inconclusive: result.inconclusive,
        pending: result.pending,
        netPoints: result.netPoints
      };
    }
  }),
  pushEvalEvents: defineAction({
    description: "Pushes a stored evaluation run's scored events into the shared events ledger as Pending, ready for operator confirmation.",
    request: object({ runId: number2().int().positive() }),
    response: object({ created: number2() }),
    async handler(ctx, args) {
      const db = ctx.db();
      const result = await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(842019)`);
        const runs = await tx.select().from(evalRuns).where(eq(evalRuns.id, args.runId));
        const run = runs[0];
        if (!run)
          throw new Error("Evaluation run not found");
        if (run.pushed)
          return { created: 0 };
        const evts = JSON.parse(run.eventsJson);
        const scored = evts.filter((e) => e.scored);
        const eventIds = await allocateEventIds(tx, scored.length);
        const now = Date.now();
        let created = 0;
        for (const e of scored) {
          const mm = Math.floor(e.t / 60);
          const ss = Math.floor(e.t % 60);
          await tx.insert(events).values({
            id: eventIds[created],
            timeLabel: `${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}`,
            memberName: "Unattributed (eval)",
            zone: "Dumbbell Rack Area",
            equip: "Dumbbell \xB7 CAM 04",
            type: e.kind === "return" ? "return" : "missing",
            status: "pending",
            pts: e.points,
            conf: 0.25,
            dur: e.durationSec != null ? `${Math.floor(e.durationSec / 60)} min ${String(e.durationSec % 60).padStart(2, "0")} s` : "grace expired",
            img: "rack-closeup",
            source: `evaluation run #${run.id}`,
            createdAt: new Date(now + created * 1000)
          });
          created += 1;
        }
        await tx.update(evalRuns).set({ pushed: true }).where(eq(evalRuns.id, args.runId));
        return { created };
      });
      ctx.invalidateQueries();
      return result;
    }
  }),
  saveLiveRun: defineAction({
    description: "Stores a canonical Python analysis summary so it remains available in Previous Runs.",
    request: object({
      runKey: string2().uuid(),
      sourceName: string2().trim().min(1).max(200),
      videoName: string2().trim().max(200).default(""),
      rackFull: number2().int().min(1).max(200),
      holdSeconds: number2().min(0).max(60),
      graceSeconds: number2().int().min(10).max(900),
      sampleCount: number2().int().min(0).max(86400 * 5),
      durationSec: number2().min(0).max(86400),
      rawTransitions: number2().int().min(0).max(86400 * 5 * 32),
      heldTransitions: number2().int().min(0).max(86400 * 5 * 32),
      scoredPlus: number2().int().min(0).max(86400 * 5),
      scoredMinus: number2().int().min(0).max(86400 * 5),
      inconclusive: number2().int().min(0).max(86400 * 5),
      pending: number2().int().min(0).max(86400 * 5),
      netPoints: number2().int().min(-86400 * 5).max(86400 * 5),
      events: array(object({
        t: number2().min(0),
        kind: string2().max(30),
        label: string2().max(120),
        from: number2(),
        to: number2(),
        durationSec: number2().nullable(),
        points: number2(),
        scored: boolean3(),
        note: string2().max(1000)
      })).max(86400 * 5)
    }),
    response: object({ runId: number2() }),
    async handler(ctx, args) {
      const db = ctx.db();
      const [existing] = await db.select({ id: evalRuns.id }).from(evalRuns).where(eq(evalRuns.runKey, args.runKey)).limit(1);
      if (existing)
        return { runId: existing.id };
      const suppressed = Math.max(0, args.rawTransitions - args.heldTransitions);
      const mapped = args.events.map((e) => ({
        t: e.t,
        kind: e.kind === "RETURN" ? "return" : e.kind === "MISSING" ? "missing" : e.kind === "PENDING" || e.kind === "TAKE" ? "pending" : "inconclusive",
        label: e.label,
        from: e.from,
        to: e.to,
        durationSec: e.durationSec,
        points: e.points,
        scored: e.scored,
        note: e.note
      }));
      try {
        const inserted = await db.insert(evalRuns).values({
          runKey: args.runKey,
          sourceName: args.sourceName,
          videoName: args.videoName,
          rackFull: args.rackFull,
          holdSeconds: args.holdSeconds,
          graceSeconds: args.graceSeconds,
          sampleCount: args.sampleCount,
          durationSec: args.durationSec,
          rawTransitions: args.rawTransitions,
          heldTransitions: args.heldTransitions,
          suppressed,
          clamped: 0,
          scoredPlus: args.scoredPlus,
          scoredMinus: args.scoredMinus,
          inconclusive: args.inconclusive,
          pending: args.pending,
          netPoints: args.netPoints,
          eventsJson: JSON.stringify(mapped),
          pushed: false
        }).returning({ id: evalRuns.id });
        const row = inserted[0];
        if (!row)
          throw new Error("saveLiveRun: insert returned no rows");
        ctx.invalidateQueries();
        return { runId: row.id };
      } catch (error) {
        const [again] = await db.select({ id: evalRuns.id }).from(evalRuns).where(eq(evalRuns.runKey, args.runKey)).limit(1);
        if (again)
          return { runId: again.id };
        throw error;
      }
    }
  }),
  pushLiveEvents: defineAction({
    description: "Saves Lab TAKE, RETURN and MISSING proposals for review. Retrying a request reuses its event IDs.",
    request: object({
      requestId: string2().uuid(),
      videoName: string2().trim().max(200).default(""),
      events: array(object({
        t: number2().min(0).max(86400),
        kind: _enum(["TAKE", "RETURN", "MISSING"]),
        trackId: number2().int().nullable(),
        identity: string2().trim().max(12).nullable().default(null),
        suggestedMemberId: number2().int().positive().optional(),
        takeId: number2().int().positive().optional(),
        durationSec: number2().nullable(),
        points: number2().int().min(-10).max(10),
        slot: number2().int().min(0).max(31).nullable().optional(),
        carryTime: number2().min(0).max(86400).nullable().optional(),
        equipment: _enum(["dumbbell", "barbell"]).optional(),
        windows: array(object({ start: number2().min(0).max(86400), end: number2().min(0).max(86400) })).min(1).max(2).optional(),
        clipStart: number2().min(0).max(86400).optional(),
        clipEnd: number2().min(0).max(86400).optional()
      })).min(1).max(200)
    }),
    response: object({ created: number2(), ids: array(string2()) }),
    async handler(ctx, args) {
      const db = ctx.db();
      const payload = JSON.stringify({
        videoName: args.videoName,
        events: args.events.map(({ suggestedMemberId, ...event }) => event)
      });
      const ids = await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(842019)`);
        const candidates = [...new Set(args.events.flatMap((event) => event.suggestedMemberId ? [event.suggestedMemberId] : []))];
        const enrolled = candidates.length ? await tx.select().from(members).where(and(inArray(members.id, candidates), eq(members.faceEnrolled, true), eq(members.trackAcross, true), eq(members.scoringEnabled, true))).for("share") : [];
        const allowed = new Set(enrolled.filter((m) => m.photoFront || m.photoRight || m.photoLeft).map((m) => m.id));
        const suggestionFor = (index) => {
          const member = args.events[index]?.suggestedMemberId;
          return member && allowed.has(member) && args.events[index]?.trackId !== null ? member : null;
        };
        const saveSuggestions = async (saved) => {
          for (const [index, id] of saved.entries()) {
            const suggestedMemberId = suggestionFor(index);
            if (suggestedMemberId !== null) {
              await tx.update(events).set({ suggestedMemberId }).where(and(eq(events.id, id), eq(events.status, "pending")));
            }
          }
          return saved;
        };
        const [byId] = await tx.select().from(liveEventBatches).where(eq(liveEventBatches.requestId, args.requestId)).limit(1);
        if (byId) {
          if (byId.payload !== payload)
            throw new Error("This save request belongs to different events.");
          return saveSuggestions(JSON.parse(byId.idsJson));
        }
        const [byPayload] = await tx.select().from(liveEventBatches).where(and(sql`md5(${liveEventBatches.payload}) = md5(${payload})`, eq(liveEventBatches.payload, payload))).limit(1);
        if (byPayload) {
          await tx.insert(liveEventBatches).values({
            requestId: args.requestId,
            payload,
            idsJson: byPayload.idsJson
          });
          return saveSuggestions(JSON.parse(byPayload.idsJson));
        }
        const eventIds = await allocateEventIds(tx, args.events.length);
        const savedIds = [];
        for (const [index, event] of args.events.entries()) {
          const id = eventIds[index];
          const clock = (time) => `${String(Math.floor(time / 60)).padStart(2, "0")}:${String(Math.floor(time % 60)).padStart(2, "0")}`;
          await tx.insert(events).values({
            id,
            suggestedMemberId: suggestionFor(index),
            timeLabel: clock(event.t),
            memberName: event.trackId === null ? "Person needs review \xB7 Live Lab" : `${event.identity ? event.identity + " \xB7 " : ""}Track ${event.trackId} \xB7 Live Lab`,
            zone: "Dumbbell Rack Area",
            equip: `${event.equipment ?? "Equipment"} \xB7 CAM 04 \xB7 Slot ${event.slot != null ? event.slot + 1 : "unknown"}`,
            type: event.kind === "TAKE" ? "take" : event.kind === "RETURN" ? "return" : "missing",
            status: "pending",
            pts: event.kind === "TAKE" ? 0 : event.points,
            conf: 0,
            dur: event.durationSec != null ? `${Math.floor(event.durationSec / 60)} min ${String(Math.floor(event.durationSec % 60)).padStart(2, "0")} s` : "Awaiting return",
            img: "",
            clip: "",
            clipStart: event.clipStart ?? null,
            clipEnd: event.clipEnd ?? null,
            source: `Live Lab output, pending frame verification \xB7 ${args.videoName}${event.takeId ? ` \xB7 Take #${event.takeId} in this run` : ""}${event.carryTime != null ? ` \xB7 carrying ${event.kind === "RETURN" ? "STOP" : "START"} at ${clock(event.carryTime)}` : ""}${event.windows ? " \xB7 Source excerpts " + event.windows.map((w) => clock(w.start) + "\u2013" + clock(w.end)).join(", ") : ""}${event.kind === "RETURN" && event.points === 0 ? " \xB7 Matching pickup unresolved" : ""}`,
            createdAt: new Date(Date.now() + savedIds.length)
          });
          savedIds.push(id);
        }
        await tx.insert(liveEventBatches).values({
          requestId: args.requestId,
          payload,
          idsJson: JSON.stringify(savedIds)
        });
        return savedIds;
      });
      ctx.invalidateQueries();
      return { created: ids.length, ids };
    }
  })
};

// server/src/operatorSession.ts
import { createHash as createHash2, timingSafeEqual } from "crypto";
var COOKIE = "allrack_session";
var MAX_AGE = 12 * 60 * 60;
var sessions = new Map;
var failedLogins = new Map;
var password = process.env.ALLRACK_OPERATOR_PASSWORD?.trim() || undefined;
var configuredEmail = process.env.ALLRACK_OPERATOR_EMAIL?.trim().toLowerCase() || undefined;
var digest = (value) => createHash2("sha256").update(value).digest();
function isOperator(request) {
  const token = request.headers.get("cookie")?.split(";").map((value) => value.trim()).find((value) => value.startsWith(COOKIE + "="))?.slice(COOKIE.length + 1);
  if (!token)
    return false;
  const expiry = sessions.get(token);
  if (!expiry || expiry <= Date.now()) {
    sessions.delete(token);
    return false;
  }
  return true;
}
async function operatorSession(request, url, trustedLocal) {
  const origin = request.headers.get("origin");
  if (origin && origin !== url.origin)
    return new Response("Forbidden", { status: 403 });
  const headers = new Headers({ "Cache-Control": "no-store" });
  const secure = url.protocol === "https:" ? "; Secure" : "";
  if (request.method === "GET")
    return Response.json({ authenticated: isOperator(request) }, { headers });
  if (request.method === "DELETE") {
    for (const value of request.headers.get("cookie")?.split(";") ?? []) {
      const cookie = value.trim();
      if (cookie.startsWith(COOKIE + "="))
        sessions.delete(cookie.slice(COOKIE.length + 1));
    }
    headers.set("Set-Cookie", COOKIE + "=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict" + secure);
    return Response.json({ authenticated: false }, { headers });
  }
  if (request.method !== "POST")
    return new Response(null, { status: 405, headers });
  if (!password && !trustedLocal) {
    return Response.json({ error: "Set an operator password before accepting network sign-ins." }, { status: 503, headers });
  }
  const length = Number(request.headers.get("content-length"));
  if (!Number.isInteger(length) || length < 1 || length > 4096)
    return new Response(null, { status: 400, headers });
  const body = await request.json().catch(() => null);
  if (!body || typeof body.email !== "string" || typeof body.password !== "string" || body.email.length > 320 || body.password.length > 512) {
    return Response.json({ error: "Enter your operator email and password." }, { status: 400, headers });
  }
  const email = body.email.trim().toLowerCase();
  const now = Date.now();
  for (const [key, record] of failedLogins)
    if (record.until <= now)
      failedLogins.delete(key);
  if ((failedLogins.get(email)?.count ?? 0) >= 10) {
    headers.set("Retry-After", String(Math.max(1, Math.ceil((failedLogins.get(email).until - now) / 1000))));
    return Response.json({ error: "Too many sign-in attempts. Wait a minute and try again." }, { status: 429, headers });
  }
  const valid = password ? timingSafeEqual(digest(password), digest(body.password)) : body.password.length > 0;
  if (!email || !valid || configuredEmail && email !== configuredEmail) {
    if (failedLogins.size >= 1000 && !failedLogins.has(email))
      failedLogins.delete(failedLogins.keys().next().value);
    const previous = failedLogins.get(email);
    failedLogins.set(email, { count: (previous?.count ?? 0) + 1, until: previous?.until ?? now + 60000 });
    return Response.json({ error: "Operator credentials did not match." }, { status: 401, headers });
  }
  failedLogins.delete(email);
  for (const [id, expiry] of sessions)
    if (expiry <= now)
      sessions.delete(id);
  if (sessions.size >= 64)
    sessions.delete(sessions.keys().next().value);
  const token = crypto.randomUUID() + crypto.randomUUID();
  sessions.set(token, now + MAX_AGE * 1000);
  headers.set("Set-Cookie", COOKIE + "=" + token + "; Path=/; Max-Age=" + MAX_AGE + "; HttpOnly; SameSite=Strict" + secure);
  return Response.json({ authenticated: true }, { headers });
}

// server/src/localMedia.ts
import { createWriteStream, statSync } from "fs";
import { mkdtemp, rm, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { Readable, Transform } from "stream";
import { pipeline } from "stream/promises";
var MAX_SOURCE_BYTES = 1024 * 1024 * 1024;
var MAX_MARKS_BYTES = 16 * 1024 * 1024;
var TTL_MS = 2 * 60 * 60 * 1000;
var MAX_SOURCES = 6;
var DEMUX = "matroska,webm,mov,mp4,m4a,3gp,3g2,mj2,avi";
var INPUT_OPTIONS = ["-protocol_whitelist", "file", "-format_whitelist", DEMUX];
var ffmpeg = Bun.which("ffmpeg");
var ffprobe = Bun.which("ffprobe");
var sources = new Map;
function error(message, status = 400) {
  return Response.json({ error: message }, { status });
}
async function remove2(id, source) {
  if (source.busy > 0)
    return false;
  sources.delete(id);
  await rm(source.dir, { recursive: true, force: true });
  return true;
}
var STUCK_BUSY_MS = 3 * 60 * 1000;
async function evictIdleSources(keep = MAX_SOURCES - 1) {
  const now = Date.now();
  for (const source of sources.values()) {
    if (source.busy > 0 && now - source.touched > STUCK_BUSY_MS)
      source.busy = 0;
  }
  while (activeUploads + sources.size > keep) {
    let oldest = null;
    for (const [id, source] of sources) {
      if (source.busy > 0)
        continue;
      if (!oldest || source.touched < oldest.source.touched)
        oldest = { id, source };
    }
    if (!oldest)
      break;
    await remove2(oldest.id, oldest.source);
  }
}
async function resetAllSources() {
  for (const [id, source] of [...sources]) {
    source.busy = 0;
    await rm(source.dir, { recursive: true, force: true }).catch(() => {});
    sources.delete(id);
  }
  activeUploads = 0;
}
var cleanupTimer = setInterval(() => {
  const cutoff = Date.now() - TTL_MS;
  for (const [id, source] of sources) {
    if (source.touched < cutoff)
      remove2(id, source).catch(console.error);
  }
}, 60000);
cleanupTimer.unref();
async function inspect(dir, signal) {
  const probe = Bun.spawn([
    ffprobe,
    "-v",
    "error",
    ...INPUT_OPTIONS,
    "-select_streams",
    "v:0",
    "-show_entries",
    "stream=width,height",
    "-of",
    "json",
    "source"
  ], { cwd: dir, stdout: "pipe", stderr: "ignore", signal });
  const result = await new Response(probe.stdout).json();
  if (await probe.exited !== 0)
    throw new Error("Could not read this video file.");
  const { width = 0, height = 0 } = result.streams?.[0] ?? {};
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 2 || width > 4096 || height > 4096 || width * height > 4096 * 2160) {
    throw new Error("Unsupported source frame size for local media processing.");
  }
  return { width, height };
}
function sampleResponse(source, fps, signal) {
  if (source.busy)
    return error("This video already has an active media job.", 409);
  source.busy++;
  let child;
  try {
    child = Bun.spawn([
      ffmpeg,
      "-nostdin",
      "-v",
      "error",
      "-threads",
      "2",
      ...INPUT_OPTIONS,
      "-i",
      "source",
      "-map",
      "0:v:0",
      "-an",
      "-vf",
      `fps=${fps}:start_time=0:round=up:eof_action=pass`,
      "-threads",
      "1",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgba",
      "pipe:1"
    ], { cwd: source.dir, stdin: "ignore", stdout: "pipe", stderr: "ignore", signal });
  } catch (cause) {
    source.busy--;
    throw cause;
  }
  child.exited.then(() => {
    source.busy--;
    source.touched = Date.now();
  });
  const reader = child.stdout.getReader();
  const stream = new ReadableStream({
    async pull(controller) {
      const next = await reader.read();
      if (next.done) {
        if (await child.exited !== 0)
          controller.error(new Error("Source decoding failed."));
        else
          controller.close();
      } else
        controller.enqueue(next.value);
    },
    async cancel() {
      child.kill();
      await reader.cancel();
      await child.exited;
    }
  });
  return new Response(stream, { headers: {
    "Content-Type": "application/octet-stream",
    "Cache-Control": "no-store",
    "X-Frame-Width": String(source.width),
    "X-Frame-Height": String(source.height)
  } });
}
async function encode2(source, args, dest, signal, maxBitrate) {
  const mp4 = dest.endsWith(".mp4");
  const rate = maxBitrate ? ["-b:v", String(maxBitrate), "-maxrate", String(maxBitrate), "-bufsize", String(maxBitrate * 2)] : ["-crf", "23", "-b:v", "0"];
  const child = Bun.spawn([
    ffmpeg,
    "-nostdin",
    "-v",
    "error",
    "-y",
    "-threads",
    "2",
    ...INPUT_OPTIONS,
    ...args,
    ...args.includes("-filter_complex") ? ["-map", "[video]"] : ["-map", "0:v:0"],
    "-an",
    ...mp4 ? ["-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p", "-movflags", "+faststart"] : ["-c:v", "libvpx", "-pix_fmt", "yuv420p", "-deadline", "realtime", "-cpu-used", "6", ...rate],
    "-threads",
    "2",
    dest
  ], { cwd: source.dir, stdin: "ignore", stdout: "ignore", stderr: "pipe", signal });
  const stderr = await new Response(child.stderr).text();
  if (await child.exited !== 0) {
    if (stderr)
      console.error("Local video encode failed:", stderr.slice(-1200));
    throw new Error("Local video encoding failed.");
  }
}
var activeUploads = 0;
async function localMedia(req, url, enabled) {
  if (!enabled || !ffmpeg || !ffprobe)
    return error("Local media service is unavailable.", 503);
  const origin = req.headers.get("origin");
  if (origin && origin !== url.origin || req.headers.get("sec-fetch-site") === "cross-site") {
    return error("Only this console may access local media.", 403);
  }
  if (req.method === "GET" && url.pathname === "/media/health") {
    return Response.json({ ok: true, sources: sources.size, uploads: activeUploads });
  }
  if (req.method === "POST" && url.pathname === "/media/reset") {
    await resetAllSources();
    return Response.json({ ok: true });
  }
  if (req.method === "POST" && url.pathname === "/media/source") {
    await evictIdleSources(0);
    if (activeUploads > 0) {
      await new Promise((r) => setTimeout(r, 300));
      if (activeUploads > 0 && sources.size === 0)
        activeUploads = 0;
    }
    if (activeUploads + sources.size >= MAX_SOURCES) {
      await resetAllSources();
    }
    if (!req.body)
      return error("Source video is empty.");
    if (Number(req.headers.get("content-length")) > MAX_SOURCE_BYTES)
      return error("Source video exceeds 1 GiB.", 413);
    activeUploads++;
    let dir;
    try {
      dir = await mkdtemp(join(tmpdir(), "allrack-media-"));
      let bytes = 0;
      await pipeline(Readable.fromWeb(req.body), new Transform({ transform(chunk, _encoding, done) {
        bytes += chunk.length;
        if (bytes > MAX_SOURCE_BYTES)
          done(new Error("Source video exceeds 1 GiB."));
        else
          done(null, chunk);
      } }), createWriteStream(join(dir, "source"), { mode: 384 }), { signal: req.signal });
      if (!bytes)
        throw new Error("Source video is empty.");
      const info = await inspect(dir, req.signal);
      const id = crypto.randomUUID();
      sources.set(id, { dir, ...info, touched: Date.now(), busy: 0 });
      dir = undefined;
      return Response.json({ id });
    } catch (cause) {
      return error(cause instanceof Error ? cause.message : "Could not stage this source.");
    } finally {
      activeUploads--;
      if (dir)
        await rm(dir, { recursive: true, force: true });
    }
  }
  const match = /^\/media\/source\/([a-f0-9-]{36})(?:\/(samples|marked|clip|equipment))?$/.exec(url.pathname);
  const source = match && sources.get(match[1]);
  if (!source || !match)
    return error("Source video is unavailable. Load it again.", 404);
  source.touched = Date.now();
  const mode = match[2];
  if (req.method === "DELETE" && !mode) {
    if (source.busy)
      return error("Media is still in use.", 409);
    await remove2(match[1], source);
    return new Response(null, { status: 204 });
  }
  if (req.method === "GET" && mode === "samples") {
    const fps = Number(url.searchParams.get("fps"));
    if (!Number.isFinite(fps) || fps < 0.5 || fps > 5)
      return error("Invalid sampling rate.");
    return sampleResponse(source, fps, req.signal);
  }
  if (req.method !== "POST" || mode !== "marked" && mode !== "clip" && mode !== "equipment")
    return error("Unsupported media request.", 405);
  if (source.busy)
    return error("This video already has an active media job.", 409);
  source.busy++;
  const output = `${crypto.randomUUID()}.${mode === "clip" ? "webm" : "mp4"}`;
  const path = join(source.dir, output);
  let handedOff = false;
  try {
    if (mode === "marked" || mode === "equipment") {
      if (Number(req.headers.get("content-length")) > MAX_MARKS_BYTES)
        return error("Overlay is too large.", 413);
      const overlay = await req.arrayBuffer();
      if (overlay.byteLength > MAX_MARKS_BYTES)
        return error("Overlay is too large.", 413);
      await writeFile(join(source.dir, "marks.ass"), new Uint8Array(overlay));
      await encode2(source, ["-i", "source", "-vf", mode === "marked" ? "fps=30,ass=marks.ass" : "fps=25,ass=marks.ass,scale=w='min(1280,iw)':h=-2"], output, req.signal);
    } else {
      let windows;
      try {
        windows = url.searchParams.has("windows") ? JSON.parse(url.searchParams.get("windows")) : [{ start: Number(url.searchParams.get("start")), end: Number(url.searchParams.get("end")) }];
      } catch {
        return error("Invalid evidence windows.");
      }
      if (!Array.isArray(windows) || windows.length < 1 || windows.length > 2 || windows.some((w, i) => !w || !Number.isFinite(w.start) || !Number.isFinite(w.end) || w.start < 0 || w.end <= w.start || w.end > 86400 || i > 0 && w.start < windows[i - 1].end))
        return error("Invalid evidence windows.");
      const seconds = windows.reduce((sum, w) => sum + w.end - w.start, 0);
      const rate = Math.min(2000000, Math.floor(64 * 1024 ** 2 * 8 / seconds));
      const args = windows.flatMap((w, i) => [...i ? INPUT_OPTIONS : [], "-ss", String(w.start), "-t", String(w.end - w.start), "-i", "source"]);
      const filter = "fps=20,scale=w='min(960,iw)':h=-2";
      if (windows.length === 1)
        args.push("-vf", filter);
      else
        args.push("-filter_complex_threads", "1", "-filter_complex", `[0:v]${filter},setpts=PTS-STARTPTS[a];[1:v]${filter},setpts=PTS-STARTPTS[b];[a][b]concat=n=2:v=1:a=0[video]`);
      await encode2(source, args, output, req.signal, rate);
    }
    const size = statSync(path).size;
    if (size < 100)
      throw new Error("Encoded video is empty.");
    const reader = Bun.file(path).stream().getReader();
    const finish = () => {
      source.busy--;
      rm(path, { force: true }).catch(console.error);
    };
    const body = new ReadableStream({
      async pull(controller) {
        try {
          const next = await reader.read();
          if (next.done) {
            finish();
            controller.close();
          } else
            controller.enqueue(next.value);
        } catch (cause) {
          finish();
          controller.error(cause);
        }
      },
      async cancel() {
        try {
          await reader.cancel();
        } finally {
          finish();
        }
      }
    });
    handedOff = true;
    return new Response(body, { headers: { "Content-Type": mode === "clip" ? "video/webm" : "video/mp4", "Content-Length": String(size), "Cache-Control": "no-store" } });
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : "Could not encode this video.", 422);
  } finally {
    if (!handedOff) {
      source.busy--;
      await rm(path, { force: true });
    }
  }
}

// server/src/memberPhotoValidation.ts
function portraitDimensions(bytes) {
  if (bytes.length < 100 || bytes[0] !== 255 || bytes[1] !== 216)
    return null;
  let offset = 2;
  while (offset + 3 < bytes.length) {
    if (bytes[offset++] !== 255)
      return null;
    while (bytes[offset] === 255)
      offset++;
    const marker = bytes[offset++];
    if (marker === undefined)
      return null;
    if (marker === 217 || marker === 218)
      break;
    if (marker === 1 || marker >= 208 && marker <= 215)
      continue;
    const length = bytes[offset] << 8 | bytes[offset + 1];
    if (length < 2 || offset + length > bytes.length)
      return null;
    if ([192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207].includes(marker)) {
      if (length < 7)
        return null;
      const height = bytes[offset + 3] << 8 | bytes[offset + 4];
      const width = bytes[offset + 5] << 8 | bytes[offset + 6];
      return width >= 256 && height >= 256 && width <= 2048 && height <= 2048 ? { width, height } : null;
    }
    offset += length;
  }
  return null;
}

// server/src/memberPortraits.ts
import { lstatSync, readdirSync as readdirSync2 } from "fs";
import { resolve as resolve4 } from "path";
var portraitColumn = (pose) => pose === "front" ? "photoFront" : pose === "right" ? "photoRight" : "photoLeft";
var PORTRAIT_FILE = /^(front|right|left)-[a-f0-9-]{36}\.jpg$/;
function portraitMtime(directory, filename, pose) {
  if (!filename.startsWith(`${pose}-`) || !PORTRAIT_FILE.test(filename))
    return null;
  try {
    const info = lstatSync(resolve4(directory, filename));
    return info.isFile() ? info.mtimeMs : null;
  } catch (error) {
    if (["ENOENT", "ENOTDIR"].includes(error.code ?? ""))
      return null;
    throw error;
  }
}
function findMemberPortrait(root, member, pose) {
  const directory = resolve4(root, String(member.id));
  const stored = member[portraitColumn(pose)];
  if (portraitMtime(directory, stored, pose) !== null)
    return stored;
  let names;
  try {
    names = readdirSync2(directory);
  } catch (error) {
    if (["ENOENT", "ENOTDIR"].includes(error.code ?? ""))
      return null;
    throw error;
  }
  const candidates = names.flatMap((name) => {
    const modified = portraitMtime(directory, name, pose);
    return modified === null ? [] : [{ name, modified }];
  });
  candidates.sort((a, b) => b.modified - a.modified || a.name.localeCompare(b.name));
  return candidates[0]?.name ?? null;
}
function memberPortraitUpdates(root, member) {
  const updates = {};
  let hasAny = false;
  for (const pose of ["front", "right", "left"]) {
    const column = portraitColumn(pose);
    const filename = findMemberPortrait(root, member, pose) ?? "";
    hasAny ||= Boolean(filename);
    if (member[column] !== filename)
      updates[column] = filename;
  }
  if (member.faceEnrolled !== hasAny)
    updates.faceEnrolled = hasAny;
  return updates;
}

// server/src/analysisSupervisors.ts
import { mkdir, open, readFile, readdir, rename, unlink } from "fs/promises";
import { resolve as resolve5 } from "path";
var jobIdShape = string2().regex(/^[a-f0-9]{32}$/);
var stateShape = object({
  saving: boolean3(),
  runId: number2().int().positive().nullable(),
  savedEvents: number2().int().nonnegative(),
  error: string2().nullable(),
  status: _enum(["save_pending", "saving", "saved", "retryable_error", "supervisor_missing"])
});
var manifestShape = object({
  version: literal(1),
  jobId: jobIdShape,
  meta: backgroundMetadata,
  config: record(string2(), unknown()),
  createdAt: number2(),
  updatedAt: number2(),
  checkpoint: object({ state: stateShape, revisions: array(tuple([string2(), string2()])) })
});
var missingSupervisor = () => ({
  saving: false,
  runId: null,
  savedEvents: 0,
  status: "supervisor_missing",
  error: "This run has no saved background-job metadata. Open its report to recover available results."
});

class AnalysisSupervisors {
  directory;
  dependencies;
  entries = new Map;
  operations = new Map;
  constructor(directory, dependencies) {
    this.directory = directory;
    this.dependencies = dependencies;
  }
  path(id) {
    return resolve5(this.directory, `${jobIdShape.parse(id)}.json`);
  }
  async write(manifest) {
    await mkdir(this.directory, { recursive: true, mode: 448 });
    const target = this.path(manifest.jobId);
    const stage = `${target}.${crypto.randomUUID()}.tmp`;
    const file = await open(stage, "wx", 384);
    try {
      await file.writeFile(JSON.stringify(manifest));
      await file.sync();
    } finally {
      await file.close();
    }
    try {
      await rename(stage, target);
      const directory = await open(this.directory, "r");
      try {
        await directory.sync();
      } finally {
        await directory.close();
      }
    } finally {
      await unlink(stage).catch(() => {});
    }
  }
  serial(id, work) {
    const result = (this.operations.get(id) ?? Promise.resolve()).catch(() => {}).then(work);
    this.operations.set(id, result);
    result.finally(() => {
      if (this.operations.get(id) === result)
        this.operations.delete(id);
    }).catch(() => {});
    return result;
  }
  start(entry) {
    const controller = new AbortController;
    const { manifest } = entry;
    entry.controller = controller;
    const watcher = startBackgroundAnalysis(manifest.jobId, manifest.meta, manifest.config, {
      ...this.dependencies(manifest.jobId, manifest.meta, controller.signal),
      signal: controller.signal,
      initial: manifest.checkpoint,
      checkpoint: async (checkpoint) => {
        const next = { ...entry.manifest, checkpoint, updatedAt: Date.now() };
        await this.write(next);
        entry.manifest = next;
      }
    });
    entry.watcher = watcher;
    return watcher.state;
  }
  async create(id, meta, config) {
    return this.serial(id, async () => {
      const previous = this.entries.get(id);
      if (previous)
        return previous.watcher?.state ?? previous.manifest.checkpoint.state;
      const manifest = manifestShape.parse({
        version: 1,
        jobId: id,
        meta,
        config,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        checkpoint: {
          revisions: [],
          state: { saving: true, status: "save_pending", runId: null, savedEvents: 0, error: null }
        }
      });
      await this.write(manifest);
      const entry = { manifest };
      this.entries.set(id, entry);
      return this.start(entry);
    });
  }
  async restore() {
    await mkdir(this.directory, { recursive: true, mode: 448 });
    for (const name of await readdir(this.directory)) {
      if (!/^[a-f0-9]{32}\.json$/.test(name))
        continue;
      try {
        const manifest = manifestShape.parse(JSON.parse(await readFile(resolve5(this.directory, name), "utf8")));
        if (`${manifest.jobId}.json` !== name)
          throw new Error("Job identity differs from its manifest filename");
        if (this.entries.has(manifest.jobId))
          continue;
        const entry = { manifest };
        this.entries.set(manifest.jobId, entry);
        if (manifest.checkpoint.state.status !== "saved")
          this.start(entry);
      } catch (error) {
        console.error(`Could not restore analysis supervisor ${name}`, error);
      }
    }
  }
  state(id) {
    const entry = this.entries.get(id);
    return entry?.watcher?.state ?? entry?.manifest.checkpoint.state;
  }
  async retry(id, restart = false) {
    return this.serial(id, async () => {
      const entry = this.entries.get(id);
      if (!entry)
        return;
      if (entry.watcher?.state.saving) {
        if (!restart)
          return entry.watcher.state;
        entry.controller?.abort();
        await entry.watcher.done;
      }
      const checkpoint = entry.manifest.checkpoint;
      entry.manifest = { ...entry.manifest, updatedAt: Date.now(), checkpoint: {
        ...checkpoint,
        state: { ...checkpoint.state, saving: true, status: "save_pending", error: null }
      } };
      await this.write(entry.manifest);
      return this.start(entry);
    });
  }
  async shutdown() {
    for (const entry of this.entries.values())
      entry.controller?.abort();
    await Promise.all([...this.entries.values()].map((entry) => entry.watcher?.done));
  }
}

// ../console-export/local-api.js
var backend = process.env.BACKEND_INTERNAL_URL?.trim() || "http://127.0.0.1:8001";
var bridge = Bun.file(new URL("./native-ort-bridge.js", import.meta.url));
async function localApi(request, url) {
  if (request.method === "GET" && url.pathname === "/native-ort-bridge.js") {
    return new Response(bridge, { headers: { "Content-Type": "text/javascript" } });
  }
  if (!url.pathname.startsWith("/api/"))
    return null;
  const headers = new Headers(request.headers);
  headers.delete("host");
  headers.delete("connection");
  try {
    return await fetch(new URL(url.pathname + url.search, backend), {
      method: request.method,
      headers,
      body: request.body,
      signal: request.signal,
      redirect: "manual"
    });
  } catch {
    return Response.json({ error: "Local backend is unavailable" }, { status: 502 });
  }
}

// server-local.ts
var PORT = Number(process.env.CONSOLE_PORT ?? 8130);
var ROOT = import.meta.dir;
var EXPORT_DIR = existsSync3(resolve6(ROOT, "dist/index.html")) ? ROOT : resolve6(ROOT, "../console-export");
var DIST_DIR = resolve6(EXPORT_DIR, "dist");
var DATA_DIR = process.env.CONSOLE_DATA_DIR ? resolve6(ROOT, process.env.CONSOLE_DATA_DIR) : resolve6(EXPORT_DIR, "data");
var CLIPS_DIR = clipsDir(DATA_DIR);
var MEMBER_PHOTOS_DIR = resolve6(DATA_DIR, "member-photos");
var MAX_CLIP_BYTES = 80 * 1024 * 1024;
var MAX_MEMBER_PHOTOS_BYTES = 6 * 1024 * 1024;
mkdirSync(DATA_DIR, { recursive: true });
mkdirSync(CLIPS_DIR, { recursive: true });
mkdirSync(MEMBER_PHOTOS_DIR, { recursive: true, mode: 448 });
chmodSync(MEMBER_PHOTOS_DIR, 448);
var db = await openConsoleDatabase();
var ctx = {
  slug: "all-rack-operator-console-2",
  invocationId: `local-${Date.now()}`,
  spaceDir: ROOT,
  db: () => db,
  invalidateQueries: () => {},
  executePrivileged: () => {
    throw new Error("privileged actions are not available in the local console");
  },
  blobs: new Proxy({}, {
    get() {
      throw new Error("blobs are not available in the local console");
    }
  })
};
async function dispatch(name, args) {
  const def = Actions[name];
  if (!def) {
    return { status: 404, body: { error: `unknown action: ${name}` } };
  }
  const parsed = def.request.safeParse(args ?? {});
  if (!parsed.success) {
    return {
      status: 400,
      body: { error: `invalid args: ${JSON.stringify(parsed.error?.issues ?? [])}` }
    };
  }
  try {
    const result = await def.handler(ctx, parsed.data);
    const checked = def.response.safeParse(result);
    if (!checked.success) {
      return { status: 500, body: { error: "response validation failed" } };
    }
    return { status: 200, body: { data: checked.data } };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { status: 400, body: { error: message } };
  }
}
function sameOrigin(req, url) {
  const origin = req.headers.get("origin");
  if (!origin)
    return true;
  try {
    const o = new URL(origin);
    return o.hostname === url.hostname && o.port === url.port;
  } catch {
    return false;
  }
}
function clipEventId(pathname, suffix) {
  const m = pathname.match(new RegExp(`^/clips/(EV-\\d+)${suffix}$`));
  return m?.[1] ?? null;
}
async function resolvePortraitFilename(member, pose) {
  const filename = findMemberPortrait(MEMBER_PHOTOS_DIR, member, pose);
  if (filename && (member[portraitColumn(pose)] !== filename || !member.faceEnrolled)) {
    await db.update(members).set({
      [portraitColumn(pose)]: filename,
      faceEnrolled: true
    }).where(eq(members.id, member.id));
  }
  return filename;
}
async function syncMemberPortraits(member) {
  const updates = memberPortraitUpdates(MEMBER_PHOTOS_DIR, member);
  if (Object.keys(updates).length) {
    await db.update(members).set(updates).where(eq(members.id, member.id));
  }
}
async function syncAllMemberPortraitsFromDisk() {
  for (const member of await db.select().from(members)) {
    await syncMemberPortraits(member);
  }
}
async function startVideoAnalysis(req, url) {
  const size = Number(req.headers.get("content-length"));
  if (!Number.isSafeInteger(size) || size < 1 || size > 1024 * 1024) {
    return Response.json({ error: "Invalid analysis configuration size." }, { status: 400 });
  }
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return Response.json({ error: "Invalid analysis configuration." }, { status: 400 });
  }
  const { background, liveEvidence: _liveEvidence, ...config } = body;
  const requested = background === undefined ? null : backgroundMetadata.safeParse(background);
  if (requested && (!requested.success || config.equipmentOnly === true)) {
    return Response.json({ error: "Invalid background rack analysis settings." }, { status: 400 });
  }
  const gallery = [];
  if (config.equipmentOnly !== true) {
    const eligible = await db.select().from(members).where(and(eq(members.faceEnrolled, true), eq(members.trackAcross, true)));
    for (const member of eligible) {
      const files = ["front", "right", "left"].map((pose) => findMemberPortrait(MEMBER_PHOTOS_DIR, member, pose)).filter((name) => name !== null);
      if (files.length)
        gallery.push({ id: member.id, files });
    }
  }
  const headers = new Headers(req.headers);
  headers.delete("content-length");
  const create = (enableBackground) => localApi(new Request(req.url, {
    method: "POST",
    headers,
    body: JSON.stringify({ ...config, memberGallery: gallery, ...enableBackground ? { liveEvidence: true } : {} }),
    signal: req.signal
  }), url);
  let response = await create(requested !== null);
  if (requested?.success && response?.status === 422) {
    await response.body?.cancel().catch(() => {});
    response = await create(false);
  }
  if (!requested?.success || !response?.ok)
    return response;
  const creation = await response.json().catch(() => null);
  if (!creation || typeof creation.id !== "string" || !/^[a-f0-9]{32}$/.test(creation.id)) {
    return Response.json({ error: "Python returned an invalid job receipt." }, { status: 502 });
  }
  if (creation.backgroundEvents !== true)
    return Response.json(creation, { status: response.status });
  try {
    const state = await supervisors.create(creation.id, requested.data, config);
    return Response.json({ ...creation, backgroundSave: state }, { status: response.status });
  } catch (error) {
    console.error("Could not persist analysis supervisor", error);
    const endpoint = new URL(`/api/video-analysis/jobs/${creation.id}`, url);
    await localApi(new Request(endpoint, { method: "DELETE" }), endpoint);
    return Response.json({ error: "Could not save the job receipt. Check server storage and retry." }, { status: 503 });
  }
}
async function handleVideoAnalysis(req, url) {
  if (req.method === "POST" && url.pathname === "/api/video-analysis/jobs")
    return startVideoAnalysis(req, url);
  if (req.method === "GET" && url.searchParams.get("view") === "summary" && /^\/api\/video-analysis\/jobs\/[a-f0-9]{32}\/(result|report)$/.test(url.pathname)) {
    return analysisSummary((path) => {
      const endpoint = new URL(path, url);
      return localApi(req, endpoint);
    }, url.pathname);
  }
  const retrySave = /^\/api\/video-analysis\/jobs\/([a-f0-9]{32})\/retry-save$/.exec(url.pathname)?.[1];
  if (retrySave && req.method === "POST") {
    const endpoint = new URL(`/api/video-analysis/jobs/${retrySave}/retry-evidence`, url);
    const evidence = await localApi(new Request(endpoint, { method: "POST", signal: req.signal }), endpoint);
    if (!evidence?.ok)
      return evidence ?? new Response("Backend unavailable", { status: 502 });
    const recovered = await evidence.json();
    const state = await supervisors.retry(retrySave, recovered.status === "running");
    return Response.json({ backgroundSave: state ?? missingSupervisor() }, { status: state ? 202 : 409 });
  }
  const id = /^\/api\/video-analysis\/jobs\/([a-f0-9]{32})$/.exec(url.pathname)?.[1];
  const state = id ? supervisors.state(id) : undefined;
  if (state?.saving && req.method === "DELETE") {
    return Response.json({ ok: true, backgroundEvents: true }, { status: 202 });
  }
  const response = await localApi(req, url);
  const retry = /^\/api\/video-analysis\/jobs\/([a-f0-9]{32})\/retry$/.exec(url.pathname)?.[1];
  if (retry && req.method === "POST" && response?.ok)
    await supervisors.retry(retry, true);
  if (id && req.method === "GET" && response?.ok) {
    const data = await response.json();
    return Response.json({ ...data, ...state || data.backgroundEvents ? {
      backgroundEvents: true,
      backgroundSave: state ?? missingSupervisor()
    } : {} }, { headers: { "Cache-Control": "no-store" } });
  }
  return response;
}
async function handleMemberPhotos(req, url) {
  if (url.pathname === "/member-photos/health") {
    return req.method === "GET" ? Response.json({ ok: true, version: 1 }, { headers: { "Cache-Control": "no-store" } }) : new Response(null, { status: 405 });
  }
  const match = /^\/member-photos\/(\d+)(?:\/(front|right|left))?$/.exec(url.pathname);
  if (!match)
    return new Response("Not found", { status: 404 });
  const id = Number(match[1]);
  const pose = match[2];
  const [member] = await db.select().from(members).where(eq(members.id, id)).limit(1);
  if (!member)
    return new Response("Member not found", { status: 404 });
  if ((req.method === "GET" || req.method === "HEAD") && pose) {
    const filename = await resolvePortraitFilename(member, pose);
    if (!filename)
      return new Response("Portrait unavailable", { status: 404 });
    const file = Bun.file(resolve6(MEMBER_PHOTOS_DIR, String(id), filename));
    if (!await file.exists())
      return new Response("Portrait unavailable", { status: 404 });
    const headers = { "Content-Type": "image/jpeg", "Content-Length": String(file.size), "Cache-Control": "private, no-store" };
    return req.method === "HEAD" ? new Response(null, { headers }) : new Response(file, { headers });
  }
  if (req.method !== "POST" || pose)
    return new Response(null, { status: 405 });
  if (!sameOrigin(req, url))
    return new Response("Forbidden", { status: 403 });
  const declared = req.headers.get("content-length");
  const length = declared === null ? 0 : Number(declared);
  if (!Number.isInteger(length) || length > MAX_MEMBER_PHOTOS_BYTES) {
    return Response.json({ error: "Three JPEG portraits must total less than 6 MB." }, { status: 413 });
  }
  const contentType = req.headers.get("content-type");
  if (!contentType?.startsWith("multipart/form-data;"))
    return Response.json({ error: "Send three portrait files." }, { status: 415 });
  let data;
  try {
    const reader = req.body?.getReader();
    if (!reader)
      throw new Error("No portrait body");
    const chunks = [];
    let received = 0;
    while (true) {
      const next = await reader.read();
      if (next.done)
        break;
      received += next.value.byteLength;
      if (received > MAX_MEMBER_PHOTOS_BYTES) {
        await reader.cancel();
        return Response.json({ error: "Three JPEG portraits must total less than 6 MB." }, { status: 413 });
      }
      chunks.push(next.value);
    }
    data = await new Response(new Blob(chunks), { headers: { "Content-Type": contentType } }).formData();
  } catch {
    return Response.json({ error: "Could not read the portrait upload." }, { status: 400 });
  }
  const poses = ["front", "right", "left"];
  const images = [];
  for (const key of poses) {
    const file = data.get(key);
    if (!(file instanceof File) || file.size < 100 || file.size > 2 * 1024 * 1024) {
      return Response.json({ error: `A valid ${key} JPEG portrait is required.` }, { status: 400 });
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!portraitDimensions(bytes))
      return Response.json({ error: `The ${key} portrait is not a valid high-resolution JPEG.` }, { status: 400 });
    images.push(bytes);
  }
  const directory = resolve6(MEMBER_PHOTOS_DIR, String(id));
  mkdirSync(directory, { recursive: true, mode: 448 });
  chmodSync(directory, 448);
  const filenames = poses.map((p) => `${p}-${crypto.randomUUID()}.jpg`);
  const written = [];
  try {
    for (let i = 0;i < poses.length; i++) {
      const path = resolve6(directory, filenames[i]);
      if (await Bun.write(path, images[i]) !== images[i].byteLength)
        throw new Error("Incomplete portrait write.");
      written.push(path);
      chmodSync(path, 384);
    }
    await db.update(members).set({
      photoFront: filenames[0],
      photoRight: filenames[1],
      photoLeft: filenames[2],
      faceEnrolled: true
    }).where(eq(members.id, id));
    return Response.json({ ok: true, memberId: id, poses });
  } catch {
    for (const path of written)
      try {
        unlinkSync3(path);
      } catch {}
    return Response.json({ error: "Could not save the portraits. Retry without adding another member." }, { status: 500 });
  }
}
async function handleClipPost(req, url) {
  const id = clipEventId(url.pathname, "");
  if (!id)
    return Response.json({ error: "invalid clip path" }, { status: 400 });
  if (!sameOrigin(req, url))
    return new Response("Forbidden", { status: 403 });
  const [event] = await db.select({ id: events.id }).from(events).where(eq(events.id, id)).limit(1);
  if (!event)
    return Response.json({ error: "event not found" }, { status: 404 });
  const len = Number(req.headers.get("content-length") ?? "0");
  if (len > MAX_CLIP_BYTES)
    return Response.json({ error: "clip too large" }, { status: 413 });
  let buf;
  try {
    buf = await req.arrayBuffer();
  } catch {
    return Response.json({ error: "video upload interrupted" }, { status: 400 });
  }
  return storeEventClip(id, buf);
}
async function handleAnalysisClipCopy(req, url, id) {
  if (!sameOrigin(req, url))
    return new Response("Forbidden", { status: 403 });
  const size = Number(req.headers.get("content-length"));
  if (!Number.isSafeInteger(size) || size < 1 || size > 512) {
    return Response.json({ error: "Invalid event clip request." }, { status: 400 });
  }
  const { jobId, clip } = await req.json().catch(() => null) ?? {};
  if (typeof jobId !== "string" || !/^[a-f0-9]{32}$/.test(jobId) || typeof clip !== "string" || !/^event-\d+\.mp4$/.test(clip)) {
    return Response.json({ error: "Invalid analysis clip reference." }, { status: 400 });
  }
  const [event] = await db.select({ clip: events.clip }).from(events).where(eq(events.id, id)).limit(1);
  if (!event)
    return Response.json({ error: "Event not found." }, { status: 404 });
  if (event.clip === `${id}.mp4` || event.clip === `${id}.webm`) {
    const file = Bun.file(resolve6(CLIPS_DIR, event.clip));
    if (await file.exists() && file.size > 0) {
      return Response.json({ ok: true, clip: event.clip, bytes: file.size });
    }
  }
  const source = new URL(`/api/video-analysis/jobs/${jobId}/clips/${clip}`, url);
  const response = await localApi(new Request(source, { signal: AbortSignal.timeout(180000) }), source);
  if (response?.status === 404) {
    return Response.json({ error: "This analysis video expired. In Events, use Attach original video to recover the clip." }, { status: 410 });
  }
  if (!response?.ok) {
    return Response.json({ error: "Could not retrieve the analysis video. Retry saving the event videos." }, { status: 502 });
  }
  const bytes = Number(response.headers.get("content-length"));
  if (bytes > MAX_CLIP_BYTES) {
    await response.body?.cancel().catch(() => {
      return;
    });
    return Response.json({ error: "Clip exceeds the event video size limit." }, { status: 413 });
  }
  const buffer = await response.arrayBuffer().catch(() => null);
  if (!buffer)
    return Response.json({ error: "Analysis video transfer was interrupted. Retry saving the event videos." }, { status: 502 });
  return storeEventClip(id, buffer);
}
async function storeEventClip(id, buf) {
  if (buf.byteLength > MAX_CLIP_BYTES)
    return Response.json({ error: "clip too large" }, { status: 413 });
  const magic = new Uint8Array(buf, 0, Math.min(12, buf.byteLength));
  const webm = magic[0] === 26 && magic[1] === 69 && magic[2] === 223 && magic[3] === 163;
  const mp4 = magic.length >= 12 && String.fromCharCode(...magic.subarray(4, 8)) === "ftyp";
  if (!webm && !mp4)
    return Response.json({ error: "Invalid WebM or MP4 video" }, { status: 400 });
  const fname = `${id}.${mp4 ? "mp4" : "webm"}`;
  const temporary = resolve6(CLIPS_DIR, `.${id}-${crypto.randomUUID()}.upload`);
  try {
    const written = await Bun.write(temporary, buf);
    if (written !== buf.byteLength)
      throw new Error("Incomplete video write");
    renameSync2(temporary, resolve6(CLIPS_DIR, fname));
    await db.update(events).set({ clip: fname }).where(eq(events.id, id));
    return Response.json({ ok: true, clip: fname, bytes: written });
  } catch {
    return Response.json({ error: "Could not store the event video. Retry the upload." }, { status: 500 });
  } finally {
    try {
      unlinkSync3(temporary);
    } catch {}
  }
}
async function handleClipGet(req, url) {
  const id = clipEventId(url.pathname, "\\.(?:mp4|webm)");
  if (!id)
    return null;
  const name = url.pathname.slice("/clips/".length);
  const [event] = await db.select({ clip: events.clip }).from(events).where(eq(events.id, id)).limit(1);
  if (event?.clip !== name)
    return new Response("Event video is not available", { status: 404 });
  return serveRangedFile(req, Bun.file(resolve6(CLIPS_DIR, name)), name.endsWith(".mp4") ? "video/mp4" : "video/webm");
}
async function serveRangedFile(req, file, type) {
  if (!await file.exists())
    return new Response("Not found", { status: 404 });
  const size = file.size;
  const headers = { "Content-Type": type, "Accept-Ranges": "bytes", "Content-Length": String(size), "Cache-Control": "no-store" };
  if (req.method === "HEAD")
    return new Response(null, { headers });
  const range = req.headers.get("range");
  if (!range) {
    return new Response(file, { headers });
  }
  const m = /^bytes=(\d*)-(\d*)$/.exec(range);
  const unsatisfied = () => new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
  if (!m || !m[1] && !m[2])
    return unsatisfied();
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size)
    return unsatisfied();
  const chunk = file.slice(start, end + 1);
  return new Response(chunk, {
    status: 206,
    headers: {
      "Content-Type": type,
      "Accept-Ranges": "bytes",
      "Content-Range": `bytes ${start}-${end}/${size}`,
      "Content-Length": String(end - start + 1),
      "Cache-Control": "no-store"
    }
  });
}
function serveStatic(pathname) {
  const rel = pathname === "/" ? "/index.html" : pathname;
  const resolved = resolve6(DIST_DIR, `.${rel}`);
  if (resolved !== DIST_DIR && !resolved.startsWith(DIST_DIR + sep)) {
    return null;
  }
  return Bun.file(resolved);
}
var supervisors = new AnalysisSupervisors(resolve6(DATA_DIR, "analysis-jobs"), (_id, meta, signal) => ({
  get: (path) => {
    const endpoint = new URL(path, "http://localhost");
    return localApi(new Request(endpoint, { signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]) }), endpoint);
  },
  saveReport: async (args) => {
    const result = await dispatch("saveLiveRun", args);
    const data = result.body;
    if (result.status !== 200 || typeof data.data?.runId !== "number")
      throw new Error(data.error ?? "No saved report ID.");
    return data.data.runId;
  },
  publishActors: (actors) => publishReportActors(db, meta, actors),
  saveEvent: (event, clip, final) => storeBackgroundEvent(db, CLIPS_DIR, MAX_CLIP_BYTES, meta, event, clip, final),
  finishEvents: (keys) => finishBackgroundEvents(db, meta, keys)
}));
await supervisors.restore();
await retryPortraitCleanup(db, ROOT);
await syncAllMemberPortraitsFromDisk();
var server;
try {
  server = Bun.serve({
    port: PORT,
    hostname: process.env.CONSOLE_HOST ?? "127.0.0.1",
    idleTimeout: 120,
    maxRequestBodySize: MAX_SOURCE_BYTES + 32 * 1024 * 1024,
    async fetch(req) {
      const url = new URL(req.url);
      const peer = server.requestIP(req)?.address;
      const hosts = ["localhost", "127.0.0.1", "::1", "[::1]", "::ffff:127.0.0.1"];
      const fromLocal = hosts.includes(peer ?? "") && hosts.includes(url.hostname);
      const trustedLocalProxy = process.env.CONSOLE_LOCAL_PROXY === "1" && hosts.includes(url.hostname);
      if (url.pathname === "/operator/session") {
        return operatorSession(req, url, fromLocal || trustedLocalProxy);
      }
      const protectedRoute = url.pathname === "/actions" || ["/clips/", "/media/", "/api/", "/member-photos/"].some((prefix) => url.pathname.startsWith(prefix));
      if (protectedRoute && !isOperator(req))
        return Response.json({ error: "Sign in to the operator console." }, { status: 401 });
      if (url.pathname.startsWith("/member-photos/"))
        return handleMemberPhotos(req, url);
      if (url.pathname.startsWith("/media/")) {
        const loopback = hosts.includes(process.env.CONSOLE_HOST ?? "127.0.0.1") && fromLocal;
        server.timeout(req, 0);
        return localMedia(req, url, loopback || trustedLocalProxy);
      }
      if (url.pathname.startsWith("/api/video-analysis/")) {
        if (!sameOrigin(req, url))
          return new Response("Forbidden", { status: 403 });
        server.timeout(req, 0);
        const response = await handleVideoAnalysis(req, url);
        return response ?? new Response("Backend unavailable", { status: 502 });
      }
      if (Number(req.headers.get("content-length")) > MAX_CLIP_BYTES) {
        return new Response("Request too large", { status: 413 });
      }
      const apiResponse = await localApi(req, url);
      if (apiResponse)
        return apiResponse;
      if (req.method === "POST" && url.pathname.startsWith("/clips/")) {
        server.timeout(req, 0);
        const analysisEventId = clipEventId(url.pathname, "/analysis");
        if (analysisEventId)
          return handleAnalysisClipCopy(req, url, analysisEventId);
        return handleClipPost(req, url);
      }
      if ((req.method === "GET" || req.method === "HEAD") && url.pathname.startsWith("/clips/")) {
        const clipRes = await handleClipGet(req, url);
        if (clipRes)
          return clipRes;
      }
      if (req.method === "POST" && url.pathname === "/actions") {
        let body;
        try {
          body = await req.json();
        } catch {
          return Response.json({ error: "invalid JSON body" }, { status: 400 });
        }
        const { status, body: out } = await dispatch(String(body?.action ?? ""), body?.args);
        return Response.json(out, { status });
      }
      if (req.method !== "GET" && req.method !== "HEAD") {
        return new Response("Method not allowed", { status: 405 });
      }
      const file = serveStatic(decodeURIComponent(url.pathname));
      if (file && await file.exists()) {
        return new Response(file);
      }
      return new Response(Bun.file(resolve6(DIST_DIR, "index.html")));
    }
  });
} catch (err) {
  const message = err instanceof Error ? err.message : String(err);
  if (/EADDRINUSE/i.test(message)) {
    console.error(`Port ${PORT} is already in use. Close the other console and try again.`);
  } else {
    console.error(`Could not start the console server: ${message}`);
  }
  process.exit(1);
}
console.log(`ALL Rack Operator Console running at http://localhost:${server.port}`);
console.log(`UI: ${DIST_DIR}`);
console.log("Console database: Postgres \xB7 operator_console");
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.once(signal, () => {
    supervisors.shutdown().finally(() => {
      server.stop(true);
      process.exit(0);
    });
  });
}
