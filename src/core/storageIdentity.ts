/** File identities must come from bigint stat calls to avoid precision loss. */
export function assertStableStorageIdentity(info:{dev:bigint;ino:bigint}):void{
 if(info.dev<0n||info.ino<=0n)throw new Error('Filesystem does not provide a stable storage identity');
}

/** Compare only identities for which the filesystem supplies a usable inode. */
export function sameStableStorageIdentity(a:{dev:bigint;ino:bigint},b:{dev:bigint;ino:bigint}):boolean{
 return a.dev>=0n&&a.ino>0n&&b.dev>=0n&&b.ino>0n&&a.dev===b.dev&&a.ino===b.ino;
}
