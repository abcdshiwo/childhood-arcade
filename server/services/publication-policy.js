export function experimentalPublicationEnabled() {
  return process.env.ARCADE_EXPERIMENTAL_UNVERIFIED === '1'
}

export function isManualBuildDetails(staticFailureDetailsJson) {
  if (!staticFailureDetailsJson) return false
  try {
    return JSON.parse(staticFailureDetailsJson)?.sourceKind === 'manual'
  } catch {
    return false
  }
}

export function canPublishManualRom({ user, allowUserPublicUpload = false }) {
  if (!user) return false
  if (user.role === 'admin') return true
  return allowUserPublicUpload === true || allowUserPublicUpload === '1'
}

export function publicationMode({
  rom,
  build,
  hasBatchReference = false,
  isManualBuild = false,
}) {
  if (!build) return null
  if (build.compatStatus === 'ready') return 'verified'
  if (
    isManualBuild &&
    !hasBatchReference &&
    build.staticStatus === 'complete' &&
    build.compatStatus === 'unverified'
  ) {
    return 'manual'
  }
  if (
    experimentalPublicationEnabled() &&
    rom?.isPublic &&
    build.staticStatus === 'complete' &&
    build.compatStatus === 'unverified' &&
    hasBatchReference
  ) {
    return 'experimental'
  }
  return null
}
