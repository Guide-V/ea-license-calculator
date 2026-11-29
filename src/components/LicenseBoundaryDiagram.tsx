import { AnimatePresence, motion } from "framer-motion";
import { useState } from "react";
import { layoutWorkers } from "../calc/k8s";
import { estateNodeCount, isNonProd, totalDeployments } from "../calc/members";
import { licensesForNode } from "../calc/perNode";
import { MAX_CLUSTERS, MAX_MEMBERS, NODE_RAM_CAP_GB, NONPROD_PRICE_FACTOR } from "../calc/rules";
import { addMember, removeMember, setClusters, setNonProdClusters } from "../calc/topology";
import type { Environment, Member, Role, Topology } from "../calc/types";
import { plural } from "../ui/format";

const VISIBLE_SETS_CAP = 4;

const ROLE_LABEL: Record<Role, string> = {
  primary: "Primary",
  secondary: "Secondary",
  hidden: "Hidden",
  delayed: "Delayed",
};

const spring = { type: "spring", stiffness: 220, damping: 28 } as const;

type EditProps = { readonly onChange?: (topology: Topology) => void };

function RemoveMemberButton({
  topology,
  member,
  index,
  onChange,
}: {
  readonly topology: Topology;
  readonly member: Member;
  readonly index: number;
  readonly onChange: (topology: Topology) => void;
}) {
  if (topology.kind === "single" || index === 0) return null;
  return (
    <div className="node-actions no-print">
      <button
        type="button"
        className="mini mini-x"
        aria-label={`Remove ${ROLE_LABEL[member.role]} member ${index + 1}`}
        onClick={() => onChange(removeMember(topology, member.id))}
      >
        x
      </button>
    </div>
  );
}

function AddMemberGhost({
  topology,
  onChange,
  label,
}: {
  readonly topology: Topology;
  readonly onChange: (t: Topology) => void;
  readonly label: string;
}) {
  if (topology.kind === "single" || topology.members.length >= MAX_MEMBERS) return null;
  return (
    <li className="ghost no-print">
      <button type="button" onClick={() => onChange(addMember(topology, "secondary", "prod"))}>
        <span aria-hidden="true">+</span> {label}
      </button>
    </li>
  );
}

function VmBox({
  topology,
  member,
  index,
  env,
  editable,
  onChange,
}: {
  readonly topology: Topology;
  readonly member: Member;
  readonly index: number;
  readonly env: Environment;
  readonly editable: boolean;
  readonly onChange?: (topology: Topology) => void;
}) {
  const licenses = licensesForNode(member.ramGB);
  const capacity = licenses * NODE_RAM_CAP_GB;
  const nonProd = env === "nonprod" || isNonProd(member);
  const tag = nonProd ? `${plural(licenses, "license")} x ${NONPROD_PRICE_FACTOR}` : plural(licenses, "license");
  return (
    <motion.li
      layout
      initial={{ opacity: 0, scale: 0.85 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.85 }}
      transition={spring}
      className={nonProd ? "vm vm-billed vm-nonprod" : "vm vm-billed"}
      aria-label={`${ROLE_LABEL[member.role]} VM, ${member.ramGB} GB, ${nonProd ? "non-prod, " : ""}${plural(licenses, "license")}`}
    >
      <div className="vm-head">
        <span className="vm-role">{ROLE_LABEL[member.role]}</span>
        <span className="vm-tag">{tag}</span>
      </div>
      <div className="vm-specs">
        {member.vcpu} vCPU, {member.ramGB} GB
      </div>
      <div className="ram-bar" aria-hidden="true">
        <motion.div
          className="ram-fill"
          initial={false}
          animate={{ width: `${Math.min(100, (member.ramGB / capacity) * 100)}%` }}
          transition={spring}
        />
        {licenses > 1 && (
          <div className="ram-notches">
            {Array.from({ length: licenses - 1 }, (_, i) => (
              <span key={i} style={{ left: `${((i + 1) / licenses) * 100}%` }} />
            ))}
          </div>
        )}
      </div>
      <div className="vm-foot">
        <span className="vm-chip">{nonProd ? "mongod · non-prod" : "mongod"}</span>
        {editable && onChange && <RemoveMemberButton topology={topology} member={member} index={index} onChange={onChange} />}
      </div>
    </motion.li>
  );
}

function VmSet({
  topology,
  env,
  editable,
  onChange,
}: {
  readonly topology: Topology;
  readonly env: Environment;
  readonly editable: boolean;
  readonly onChange?: (topology: Topology) => void;
}) {
  return (
    <ul className="vm-grid">
      <AnimatePresence initial={false}>
        {topology.members.map((member, index) => (
          <VmBox
            key={member.id}
            topology={topology}
            member={member}
            index={index}
            env={env}
            editable={editable}
            onChange={onChange}
          />
        ))}
      </AnimatePresence>
      {editable && onChange && <AddMemberGhost topology={topology} onChange={onChange} label="Add node" />}
    </ul>
  );
}

function K8sSet({
  topology,
  editable,
  onChange,
}: {
  readonly topology: Topology;
  readonly editable: boolean;
  readonly onChange?: (topology: Topology) => void;
}) {
  const workers = layoutWorkers(topology);
  const indexOf = (member: Member) => topology.members.findIndex((entry) => entry.id === member.id);
  return (
    <ul className="worker-grid">
      {workers.map((worker) => {
        const total = Math.max(worker.ramGB, worker.pods.reduce((sum, pod) => sum + pod.ramGB, 0));
        return (
          <motion.li key={worker.index} layout transition={spring} className="worker">
            <div className="worker-head">
              <span>Worker {worker.index + 1}</span>
              <span className="worker-ram">{worker.ramGB} GB, not licensed</span>
            </div>
            <div className="worker-bar" aria-hidden="true">
              {worker.pods.map((pod) => (
                <motion.div
                  key={pod.id}
                  layout
                  transition={spring}
                  className="seg-pod seg-counted"
                  style={{ width: `${(pod.ramGB / total) * 100}%` }}
                  title={`${ROLE_LABEL[pod.role]} pod, limit ${pod.ramGB} GB`}
                />
              ))}
              {worker.notCountedGB > 0 && (
                <div className="seg-rest" style={{ width: `${(worker.notCountedGB / total) * 100}%` }} />
              )}
            </div>
            <ul className="pod-list">
              {worker.pods.map((pod) => (
                <li key={pod.id} className="pod pod-counted">
                  <span>
                    {ROLE_LABEL[pod.role]}
                    <small> {pod.ramGB} GB</small>
                  </span>
                  <span className="pod-right">
                    <span className="vm-tag">counts</span>
                    {editable && onChange && (
                      <RemoveMemberButton topology={topology} member={pod} index={indexOf(pod)} onChange={onChange} />
                    )}
                  </span>
                </li>
              ))}
            </ul>
            <p className="worker-note">
              {worker.overCommitted ? "Limits exceed worker RAM" : `${worker.notCountedGB} GB not counted`}
            </p>
          </motion.li>
        );
      })}
      {editable && onChange && <AddMemberGhost topology={topology} onChange={onChange} label="Add pod" />}
    </ul>
  );
}

type EnvGroup = {
  readonly env: Environment;
  readonly label: string;
  readonly count: number;
};

const envGroups = (topology: Topology): readonly EnvGroup[] =>
  [
    { env: "prod" as const, label: "Prod", count: topology.clusters },
    { env: "nonprod" as const, label: "Non-prod", count: topology.nonProdClusters },
  ].filter((group) => group.count > 0);

const estateBadge = (topology: Topology): string | null => {
  const total = totalDeployments(topology);
  if (total <= 1) return null;
  const parts: string[] = [];
  if (topology.clusters > 0) parts.push(`${topology.clusters} prod`);
  if (topology.nonProdClusters > 0) parts.push(`${topology.nonProdClusters} non-prod`);
  const unit = topology.kind === "single" ? "deployments" : "replica sets";
  return `${parts.join(" + ")} ${unit}, ${plural(estateNodeCount(topology), "node")} total`;
};

type Props = { readonly topology: Topology } & EditProps;

export function LicenseBoundaryDiagram({ topology, onChange }: Props) {
  const [expanded, setExpanded] = useState<Record<Environment, boolean>>({ prod: false, nonprod: false });
  const badge = estateBadge(topology);
  const groups = envGroups(topology);
  const isVm = topology.hosting === "vm";
  const unitLabel = topology.kind === "single" ? "deployment" : "replica set";
  const shortUnit = topology.kind === "single" ? "deployment" : "set";
  const canRemoveAnySet = totalDeployments(topology) > 1;

  const removeSet = (env: Environment) => {
    if (!onChange) return;
    onChange(
      env === "prod"
        ? setClusters(topology, topology.clusters - 1)
        : setNonProdClusters(topology, topology.nonProdClusters - 1),
    );
  };

  return (
    <figure className="diagram" aria-label="License boundary diagram">
      <figcaption className="diagram-head">
        <span>
          {isVm
            ? "Each dashed VM box is a licensed unit"
            : "Only dashed pod memory limits count, not requests or worker RAM"}
        </span>
        {badge && <span className="chip chip-strong">{badge}</span>}
      </figcaption>

      <div className="env-groups">
        {groups.map((group, groupIndex) => {
          const isExpanded = expanded[group.env];
          const visibleCount = isExpanded ? group.count : Math.min(group.count, VISIBLE_SETS_CAP);
          const hiddenCount = group.count - visibleCount;
          const groupNodes = group.count * topology.members.length;
          const pricingTag =
            group.env === "nonprod"
              ? isVm
                ? `${Math.round(NONPROD_PRICE_FACTOR * 100)}% per-node`
                : "full RAM in pool"
              : null;

          return (
            <section
              key={group.env}
              className={group.env === "nonprod" ? "env-group env-group-nonprod" : "env-group"}
              aria-label={`${group.label} environment`}
            >
              <div className="env-group-head">
                <div className="env-group-title">
                  <span className={group.env === "nonprod" ? "env-dot env-dot-nonprod" : "env-dot"} aria-hidden="true" />
                  <strong>{group.label}</strong>
                  <span className="env-meta">
                    {plural(group.count, unitLabel)}, {plural(groupNodes, isVm ? "node" : "pod")}
                    {pricingTag ? `, ${pricingTag}` : ""}
                  </span>
                </div>
              </div>

              <div className="env-sets">
                {Array.from({ length: visibleCount }, (_, setIndex) => {
                  const isFirstEditable = groupIndex === 0 && setIndex === 0;
                  const showSetLabel = group.count > 1 || groups.length > 1;
                  return (
                    <div key={`${group.env}-${setIndex}`} className="env-set">
                      {showSetLabel && (
                        <div className="env-set-head">
                          <span className="env-set-label">
                            {group.label} #{setIndex + 1}
                          </span>
                          {onChange && canRemoveAnySet && (
                            <button
                              type="button"
                              className="mini mini-x no-print"
                              aria-label={`Remove ${group.label.toLowerCase()} ${shortUnit} ${setIndex + 1}`}
                              onClick={() => removeSet(group.env)}
                            >
                              Remove {shortUnit}
                            </button>
                          )}
                        </div>
                      )}
                      {isVm ? (
                        <VmSet topology={topology} env={group.env} editable={isFirstEditable} onChange={onChange} />
                      ) : (
                        <K8sSet topology={topology} editable={isFirstEditable} onChange={onChange} />
                      )}
                    </div>
                  );
                })}
              </div>

              {hiddenCount > 0 && (
                <div className="env-overflow">
                  <span>
                    + {plural(hiddenCount, `more identical ${group.label.toLowerCase()} ${unitLabel}`)} (
                    {plural(hiddenCount * topology.members.length, isVm ? "node" : "pod")})
                  </span>
                  <button
                    type="button"
                    className="mini no-print"
                    onClick={() => setExpanded((prev) => ({ ...prev, [group.env]: true }))}
                  >
                    Show all {group.count}
                  </button>
                </div>
              )}

              {isExpanded && group.count > VISIBLE_SETS_CAP && (
                <div className="env-overflow no-print">
                  <span>Showing all {group.count}</span>
                  <button
                    type="button"
                    className="mini"
                    onClick={() => setExpanded((prev) => ({ ...prev, [group.env]: false }))}
                  >
                    Show fewer
                  </button>
                </div>
              )}
            </section>
          );
        })}
      </div>

      {onChange && (
        <div className="env-actions no-print">
          <button
            type="button"
            className="env-add-btn"
            disabled={topology.clusters >= MAX_CLUSTERS}
            onClick={() => onChange(setClusters(topology, topology.clusters + 1))}
          >
            + Add prod {shortUnit}
          </button>
          <button
            type="button"
            className="env-add-btn env-add-nonprod"
            disabled={topology.nonProdClusters >= MAX_CLUSTERS}
            onClick={() => onChange(setNonProdClusters(topology, topology.nonProdClusters + 1))}
          >
            {isVm
              ? `+ Add non-prod ${shortUnit} (${Math.round(NONPROD_PRICE_FACTOR * 100)}%)`
              : `+ Add non-prod ${shortUnit}`}
          </button>
        </div>
      )}
    </figure>
  );
}
