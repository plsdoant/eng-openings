import React, { memo } from "react";
import * as draw from "./draw";

const html = (markup: string) => ({ __html: markup });

/** A drawing whose markup is a whole <svg>. The wrapper takes up no space. */
const Whole = memo(function Whole({ markup }: { markup: string }) {
  return <span className="art" aria-hidden="true" dangerouslySetInnerHTML={html(markup)} />;
});

/** The package under a job's label. */
export const Pack = memo(function Pack(p: { id: string; kind: string; fresh?: boolean; preferred?: boolean }) {
  return <Whole markup={draw.pack(p.id, p.kind, p.fresh, p.preferred)} />;
});

export const Small = memo(function Small({ kind }: { kind: string }) {
  return (
    <svg className="small" width="34" height="16" aria-hidden="true" focusable="false" dangerouslySetInnerHTML={html(draw.small(kind))} />
  );
});

/** Where an application stands: the box opens as it goes on. */
export const Mark = memo(function Mark({ status }: { status: string }) {
  return (
    <svg className="mark" width="24" height="18" aria-hidden="true" focusable="false" dangerouslySetInnerHTML={html(draw.stage(status, 4, 5))} />
  );
});

/** `id` has to be the only one of its kind on the page. */
export const Lacing = ({ id }: { id: string }) => <Whole markup={draw.lacing("lace-" + id)} />;
export const Curtain = ({ id }: { id: string }) => <Whole markup={draw.curtain("strips-" + id)} />;
export const Parted = () => <Whole markup={draw.parted("torn")} />;
export const BeltEnd = () => <Whole markup={draw.end()} />;

type Dropped = { id: string; kind: string }[];

/** The bin beside the belt. Oldest first, piled up from the bottom. */
export const Trough = memo(function Trough({ list }: { list: Dropped }) {
  return (
    <div className="trough" aria-hidden="true">
      <div className="trough-in">
        <svg width="58" height="100%">
          <svg y="100%" overflow="visible" dangerouslySetInnerHTML={html(draw.heap(list, 58, 0))} />
        </svg>
      </div>
    </div>
  );
});

export { draw, html };
