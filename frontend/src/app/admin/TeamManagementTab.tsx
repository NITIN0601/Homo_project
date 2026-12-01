import React, { useCallback, useEffect, useState } from "react";
import { api } from "@app/api/apiServiceFacade";
import { useAuth } from "@app/store";
import { USE_MOCK_DATA } from "@core/config";
import { demoTeamService } from "../../domains/iam-auth/api/demoTeamService";
import type { TenantInvitation, TenantMember, TenantRole } from "../../domains/iam-auth/api/tenantTeamService";

interface TeamManagementTabProps {
  hospitalId: string;
}

const permissionLabel = (permission: string) =>
  permission.split(".").map((part) => part.replaceAll("_", " ")).join(" · ");

export const TeamManagementTab: React.FC<TeamManagementTabProps> = ({ hospitalId }) => {
  const { authUser } = useAuth();
  const [roles, setRoles] = useState<TenantRole[]>([]);
  const [members, setMembers] = useState<TenantMember[]>([]);
  const [invitations, setInvitations] = useState<TenantInvitation[]>([]);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [roleName, setRoleName] = useState("");
  const [rolePermissions, setRolePermissions] = useState<string[]>([]);
  const [inviteName, setInviteName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [invitePhone, setInvitePhone] = useState("");
  const [inviteRoleId, setInviteRoleId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadVersion, setLoadVersion] = useState(0);

  const loadTeam = useCallback(() => USE_MOCK_DATA
    ? Promise.all([
      demoTeamService.roles(hospitalId),
      demoTeamService.members(hospitalId, authUser),
      demoTeamService.invitations(hospitalId),
      demoTeamService.permissions(),
    ])
    : Promise.all([
      api.team.roles(hospitalId), api.team.members(hospitalId),
      api.team.invitations(hospitalId), api.team.permissions(),
    ]), [hospitalId, authUser]);

  const refresh = useCallback(async () => {
    const [nextRoles, nextMembers, nextInvitations, nextPermissions] = await loadTeam();
    setRoles(nextRoles);
    setMembers(nextMembers);
    setInvitations(nextInvitations);
    setPermissions(nextPermissions);
    setInviteRoleId((current) => current || nextRoles.find((role) => role.role_key === "doctor")?.id || "");
  }, [loadTeam]);

  useEffect(() => {
    let active = true;
    setLoaded(false);
    setError(null);
    setNotice(null);
    setRoleName("");
    setRolePermissions([]);
    setInviteName("");
    setInviteEmail("");
    setInvitePhone("");
    setInviteRoleId("");
    void loadTeam().then(([nextRoles, nextMembers, nextInvitations, nextPermissions]) => {
      if (!active) return;
      setRoles(nextRoles);
      setMembers(nextMembers);
      setInvitations(nextInvitations);
      setPermissions(nextPermissions);
      setInviteRoleId(nextRoles.find((role) => role.role_key === "doctor")?.id || "");
      setLoaded(true);
    }).catch((loadError: unknown) => {
      if (active) {
        const detail = loadError instanceof Error ? loadError.message : "Unknown error";
        setError(`Could not load partner team data. ${detail}`);
      }
    });
    return () => { active = false; };
  }, [loadTeam, loadVersion]);

  const togglePermission = (permission: string) => {
    setRolePermissions((current) =>
      current.includes(permission)
        ? current.filter((value) => value !== permission)
        : [...current, permission],
    );
  };

  const handleCreateRole = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const team = USE_MOCK_DATA ? demoTeamService : api.team;
      await team.createRole(hospitalId, { name: roleName, permissions: rolePermissions });
      setRoleName("");
      setRolePermissions([]);
      setNotice(USE_MOCK_DATA ? "Demo role saved in this browser." : "Custom role created.");
      await refresh();
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : "Could not create the role.");
    } finally {
      setBusy(false);
    }
  };

  const handleInvite = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      let message: string;
      if (USE_MOCK_DATA) {
        await demoTeamService.invite(hospitalId, {
          name: inviteName, email: inviteEmail, phone: invitePhone || undefined, roleId: inviteRoleId,
        });
        message = "Demo invitation saved in this browser. No email was sent and no account was created.";
      } else {
        const result = await api.auth.invite({
          name: inviteName,
          email: inviteEmail,
          phone: invitePhone || undefined,
          role: "staff",
          role_id: inviteRoleId,
          hospital_id: hospitalId,
          send_email: true,
          send_sms: false,
        });
        message = result.message || "Invitation sent by email.";
      }
      setInviteName("");
      setInviteEmail("");
      setInvitePhone("");
      setNotice(message);
      await refresh();
    } catch (inviteError) {
      const inviteMessage = inviteError instanceof Error ? inviteError.message : "Could not send the invitation.";
      try {
        await refresh();
      } catch (refreshError) {
        const refreshMessage = refreshError instanceof Error ? refreshError.message : "team data could not be refreshed";
        setError(`${inviteMessage} Team refresh also failed: ${refreshMessage}`);
        return;
      }
      setError(inviteMessage);
    } finally {
      setBusy(false);
    }
  };

  const handleResend = async (invitationId: string) => {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const team = USE_MOCK_DATA ? demoTeamService : api.team;
      const result = await team.resendInvitation(hospitalId, invitationId);
      setNotice(result.message);
      await refresh();
    } catch (resendError) {
      setError(resendError instanceof Error ? resendError.message : "Could not resend the invitation.");
    } finally {
      setBusy(false);
    }
  };

  const activeInvitations = invitations.filter(
    (invitation) => !invitation.accepted_at && !invitation.revoked_at && Date.parse(invitation.expires_at) > Date.now(),
  );

  return (
    <section className="space-y-5">
      <header>
        <h2 className="text-xl font-extrabold text-stone-900">Partner team</h2>
        <p className="mt-1 text-sm text-stone-600">{USE_MOCK_DATA ? "Explore sample roles, the demo account, and simulated invitations." : "Manage tenant roles, members, and email invitations."}</p>
      </header>

      {USE_MOCK_DATA && <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Demo only: data is stored in this browser. Use synthetic details. No email, real account, access rights, or tenant isolation is created.</p>}
      {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}

      {!loaded && (error
        ? <button type="button" onClick={() => setLoadVersion((version) => version + 1)} className="rounded-lg bg-stone-800 px-4 py-2 text-sm font-bold text-white">Retry</button>
        : <p role="status">Loading partner team…</p>)}
      {loaded && <>
      <div className="grid gap-5 lg:grid-cols-2">
        <form onSubmit={handleInvite} className="space-y-3 rounded-2xl border border-stone-200 bg-white p-4">
          <h3 className="font-bold text-stone-900">{USE_MOCK_DATA ? "Create a demo invitation" : "Invite a team member"}</h3>
          <label className="block text-xs font-semibold text-stone-700">
            Full name
            <input required minLength={2} value={inviteName} onChange={(event) => setInviteName(event.target.value)} className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2" />
          </label>
          <label className="block text-xs font-semibold text-stone-700">
            Work email
            <input required type="email" value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2" />
          </label>
          <label className="block text-xs font-semibold text-stone-700">
            Phone (optional)
            <input type="tel" value={invitePhone} onChange={(event) => setInvitePhone(event.target.value)} className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2" />
          </label>
          <label className="block text-xs font-semibold text-stone-700">
            Tenant role
            <select required value={inviteRoleId} onChange={(event) => setInviteRoleId(event.target.value)} className="mt-1 w-full rounded-lg border border-stone-200 bg-white px-3 py-2">
              <option value="" disabled>Select a role</option>
              {roles.map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}
            </select>
          </label>
          <button type="submit" disabled={busy || !inviteRoleId} className="rounded-lg bg-emerald-800 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
            {busy ? "Working…" : USE_MOCK_DATA ? "Save demo invitation" : "Send email invitation"}
          </button>
        </form>

        <form onSubmit={handleCreateRole} className="space-y-3 rounded-2xl border border-stone-200 bg-white p-4">
          <h3 className="font-bold text-stone-900">Create a custom role</h3>
          <label className="block text-xs font-semibold text-stone-700">
            Role name
            <input required minLength={2} maxLength={80} value={roleName} onChange={(event) => setRoleName(event.target.value)} className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2" />
          </label>
          <fieldset className="max-h-52 space-y-2 overflow-y-auto rounded-lg border border-stone-100 p-3">
            <legend className="px-1 text-xs font-bold text-stone-700">Permissions</legend>
            {permissions.map((permission) => (
              <label key={permission} className="flex items-center gap-2 text-xs text-stone-700">
                <input type="checkbox" checked={rolePermissions.includes(permission)} onChange={() => togglePermission(permission)} />
                {permissionLabel(permission)}
              </label>
            ))}
          </fieldset>
          <button type="submit" disabled={busy || !roleName.trim() || rolePermissions.length === 0} className="rounded-lg bg-stone-800 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
            Create role
          </button>
        </form>
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="rounded-2xl border border-stone-200 bg-white p-4">
          <h3 className="mb-3 font-bold text-stone-900">Roles ({roles.length})</h3>
          <ul className="space-y-3">
            {roles.map((role) => (
              <li key={role.id} className="border-b border-stone-100 pb-2 last:border-0">
                <p className="text-sm font-semibold text-stone-800">{role.name}{role.is_system ? <span className="ml-2 text-[10px] uppercase text-stone-400">default</span> : null}</p>
                <p className="text-xs text-stone-500">{role.permissions.length} permissions</p>
              </li>
            ))}
          </ul>
        </div>

        <div className="rounded-2xl border border-stone-200 bg-white p-4">
          <h3 className="mb-3 font-bold text-stone-900">Members ({members.length})</h3>
          <ul className="space-y-3">
            {members.map((member) => (
              <li key={member.id} className="border-b border-stone-100 pb-2 last:border-0">
                <p className="text-sm font-semibold text-stone-800">{member.clinic_users?.name || member.user_id}</p>
                <p className="text-xs text-stone-600">{member.clinic_users?.email}</p>
                <p className="text-[11px] text-stone-500">{member.tenant_roles?.name} · {member.status}</p>
              </li>
            ))}
          </ul>
        </div>

        <div className="rounded-2xl border border-stone-200 bg-white p-4">
          <h3 className="mb-3 font-bold text-stone-900">Pending invitations ({activeInvitations.length})</h3>
          <ul className="space-y-3">
            {activeInvitations.map((invitation) => (
              <li key={invitation.id} className="border-b border-stone-100 pb-2 last:border-0">
                <p className="text-sm font-semibold text-stone-800">{invitation.name}</p>
                <p className="text-xs text-stone-600">{invitation.email}</p>
                <p className="text-[11px] text-stone-500">{invitation.tenant_roles?.name} · expires {new Date(invitation.expires_at).toLocaleDateString()}</p>
                <button type="button" disabled={busy} onClick={() => void handleResend(invitation.id)} className="mt-1 text-[11px] font-semibold text-emerald-800 underline disabled:opacity-50">
                  {USE_MOCK_DATA ? "Refresh demo invitation" : "Resend invitation"}
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
      </>}
    </section>
  );
};
