// @ts-nocheck: vendored from esp32-doom tools/whd, verified byte identical there; kept unchanged.
/*
 * Copyright (c) 20222 Graham Sanderson
 *
 * SPDX-License-Identifier: BSD-3-Clause
 *
 * Name tables from rp2040-doom src/whd_gen/whd_gen.cpp and src/whddata.h.
 */

export const namedLumps: string[] = [
    'PLAYPAL', 'ENDOOM', 'P_START', 'P_END', 'GENMIDI', 'COLORMAP', 'TEXTURE1', 'TEXTURE2', 'F_START',
    'F_SKY1', 'F_END', 'S_START', 'S_END', 'CREDIT', 'HELP', 'HELP1', 'HELP2', 'PFUB1', 'PFUB2', 'ENDPIC',
    'TITLEPIC', 'INTERPIC', 'VICTORY2', 'BOSSBACK', 'FLOOR4_8', 'SFLR6_1', 'MFLR8_4', 'MFLR8_3', 'SLIME16',
    'RROCK14', 'RROCK07', 'RROCK17', 'RROCK13', 'RROCK19', 'SLIME16', 'RROCK14', 'RROCK07', 'RROCK17',
    'RROCK13', 'RROCK19', 'SLIME16', 'RROCK14', 'RROCK07', 'RROCK17', 'RROCK13', 'RROCK19', 'E4M1', 'E3M1',
];

export const run16MenuVpatches: string[] = [
    'M_RDTHIS', 'M_OPTION', 'M_QUITG', 'M_NGAME', 'M_THERMR', 'M_THERMM', 'M_THERML', 'M_ENDGAM', 'M_PAUSE',
    'M_MESSG', 'M_MSGON', 'M_MSGOFF', 'M_EPISOD', 'M_EPI1', 'M_EPI2', 'M_EPI3', 'M_EPI4', 'M_HURT', 'M_JKILL',
    'M_ROUGH', 'M_SKILL', 'M_NEWG', 'M_ULTRA', 'M_NMARE', 'M_SVOL', 'M_OPTTTL', 'M_SAVEG', 'M_LOADG',
    'M_DISP', 'M_MSENS', 'M_GDHIGH', 'M_GDLOW', 'M_DETAIL', 'M_DISOPT', 'M_SCRNSZ', 'M_SGTTL', 'M_LGTTL',
    'M_SFXVOL', 'M_MUSVOL', 'M_LSLEFT', 'M_LSCNTR', 'M_LSRGHT', 'M_DTHMCH', 'M_GAME', 'M_HOST', 'M_JOIN',
    'M_NAME', 'M_NETWK', 'M_TWO', 'WISPLAT', 'WIURH0', 'WIURH1',
];

export const alpha16ShpalRedVpatches: string[] = [
    'STCFN033', 'STCFN034', 'STCFN035', 'STCFN036', 'STCFN037', 'STCFN038', 'STCFN039', 'STCFN040',
    'STCFN041', 'STCFN042', 'STCFN043', 'STCFN044', 'STCFN045', 'STCFN046', 'STCFN047', 'STCFN048',
    'STCFN049', 'STCFN050', 'STCFN051', 'STCFN052', 'STCFN053', 'STCFN054', 'STCFN055', 'STCFN056',
    'STCFN057', 'STCFN058', 'STCFN059', 'STCFN060', 'STCFN061', 'STCFN062', 'STCFN063', 'STCFN064',
    'STCFN065', 'STCFN066', 'STCFN067', 'STCFN068', 'STCFN069', 'STCFN070', 'STCFN071', 'STCFN072',
    'STCFN073', 'STCFN074', 'STCFN075', 'STCFN076', 'STCFN077', 'STCFN078', 'STCFN079', 'STCFN080',
    'STCFN081', 'STCFN082', 'STCFN083', 'STCFN084', 'STCFN085', 'STCFN086', 'STCFN087', 'STCFN088',
    'STCFN089', 'STCFN090', 'STCFN091', 'STCFN092', 'STCFN093', 'STCFN094', 'STCFN095', 'STCFN121',
    'STTMINUS', 'STTNUM0', 'STTNUM1', 'STTNUM2', 'STTNUM3', 'STTNUM4', 'STTNUM5', 'STTNUM6', 'STTNUM7',
    'STTNUM8', 'STTNUM9', 'STTPRCNT', 'WICOLON', 'WIENTER', 'WIF', 'WIFRGS', 'WIKILRS', 'WIMINUS', 'WIMSTAR',
    'WIMSTT', 'WINUM0', 'WINUM1', 'WINUM2', 'WINUM3', 'WINUM4', 'WINUM5', 'WINUM6', 'WINUM7', 'WINUM8',
    'WINUM9', 'WIOSTF', 'WIOSTI', 'WIOSTK', 'WIOSTS', 'WIP1', 'WIP2', 'WIP3', 'WIP4', 'WIPAR', 'WIPCNT',
    'WISCRT2', 'WISUCKS', 'WITIME', 'WIVCTMS',
];

export const alpha16ShpalWhiteVpatches: string[] = [
    'WIBP1', 'WIBP2', 'WIBP3', 'WIBP4', 'WILV00', 'WILV01', 'WILV02', 'WILV03', 'WILV04', 'WILV05', 'WILV06',
    'WILV07', 'WILV08', 'WILV10', 'WILV11', 'WILV12', 'WILV13', 'WILV14', 'WILV15', 'WILV16', 'WILV17',
    'WILV18', 'WILV20', 'WILV21', 'WILV22', 'WILV23', 'WILV24', 'WILV25', 'WILV26', 'WILV27', 'WILV28',
    'WILV30', 'WILV31', 'WILV32', 'WILV33', 'WILV34', 'WILV35', 'WILV36', 'WILV37', 'WILV38', 'CWILV00',
    'CWILV01', 'CWILV02', 'CWILV03', 'CWILV04', 'CWILV05', 'CWILV06', 'CWILV07', 'CWILV08', 'CWILV09',
    'CWILV10', 'CWILV11', 'CWILV12', 'CWILV13', 'CWILV14', 'CWILV15', 'CWILV16', 'CWILV17', 'CWILV18',
    'CWILV19', 'CWILV20', 'CWILV21', 'CWILV22', 'CWILV23', 'CWILV24', 'CWILV25', 'CWILV26', 'CWILV27',
    'CWILV28', 'CWILV29', 'CWILV30', 'CWILV31', 'CWILV32', 'CWILV33', 'CWILV34', 'CWILV35', 'CWILV36',
    'CWILV37', 'CWILV38', 'CWILV39',
];

export const alphaShpalGreyGraphics: string[] = [
    'STBAR', 'STARMS',
];

export const alpha16StatusVpatches: string[] = [
    'STYSNUM0', 'STYSNUM1', 'STYSNUM2', 'STYSNUM3', 'STYSNUM4', 'STYSNUM5', 'STYSNUM6', 'STYSNUM7',
    'STYSNUM8', 'STYSNUM9', 'STKEYS0', 'STKEYS1', 'STKEYS2', 'STKEYS3', 'STKEYS4', 'STKEYS5', 'STGNUM0',
    'STGNUM1', 'STGNUM2', 'STGNUM3', 'STGNUM4', 'STGNUM5', 'STGNUM6', 'STGNUM7', 'STGNUM8', 'STGNUM9',
];

export const specialPlayerBackgroundVpatches: string[] = [
    'STFB0', 'STFB1', 'STFB2', 'STFB3', 'STPB0', 'STPB1', 'STPB2', 'STPB3',
];

export const run64FaceVpatches: string[] = [
    'STFST00', 'STFST01', 'STFST02', 'STFTR00', 'STFTL00', 'STFOUCH0', 'STFEVL0', 'STFKILL0', 'STFST10',
    'STFST11', 'STFST12', 'STFTR10', 'STFTL10', 'STFOUCH1', 'STFEVL1', 'STFKILL1', 'STFST20', 'STFST21',
    'STFST22', 'STFTR20', 'STFTL20', 'STFOUCH2', 'STFEVL2', 'STFKILL2', 'STFST30', 'STFST31', 'STFST32',
    'STFTR30', 'STFTL30', 'STFOUCH3', 'STFEVL3', 'STFKILL3', 'STFST40', 'STFST41', 'STFST42', 'STFTR40',
    'STFTL40', 'STFOUCH4', 'STFEVL4', 'STFKILL4', 'STFGOD0', 'STFDEAD0',
];

export const run16MiscVpatches: string[] = [
    'AMMNUM0', 'AMMNUM1', 'AMMNUM2', 'AMMNUM3', 'AMMNUM4', 'AMMNUM5', 'AMMNUM6', 'AMMNUM7', 'AMMNUM8',
    'AMMNUM9', 'END0', 'END1', 'END2', 'END3', 'END4', 'END5', 'END6',
];

export const run64MiscVpatches: string[] = [
    'M_SKULL1', 'M_SKULL2', 'M_THERMO', 'WIA00000', 'WIA00001', 'WIA00002', 'WIA00100', 'WIA00101',
    'WIA00102', 'WIA00200', 'WIA00201', 'WIA00202', 'WIA00300', 'WIA00301', 'WIA00302', 'WIA00400',
    'WIA00401', 'WIA00402', 'WIA00500', 'WIA00501', 'WIA00502', 'WIA00600', 'WIA00601', 'WIA00602',
    'WIA00700', 'WIA00701', 'WIA00702', 'WIA00800', 'WIA00801', 'WIA00802', 'WIA00900', 'WIA00901',
    'WIA00902', 'WIA10000', 'WIA10100', 'WIA10200', 'WIA10300', 'WIA10400', 'WIA10500', 'WIA10600',
    'WIA10700', 'WIA10701', 'WIA10702', 'WIA20000', 'WIA20001', 'WIA20002', 'WIA20100', 'WIA20101',
    'WIA20102', 'WIA20200', 'WIA20201', 'WIA20202', 'WIA20300', 'WIA20301', 'WIA20302', 'WIA20400',
    'WIA20401', 'WIA20402', 'WIA20500', 'WIA20501', 'WIA20502',
];

export const run256MiscVpatches: string[] = [
    'M_DOOM',
];

export const splashGraphics: string[] = [
    'HELP', 'HELP1', 'HELP2', 'CREDIT', 'ENDPIC', 'TITLEPIC', 'INTERPIC', 'VICTORY2', 'BOSSBACK', 'PFUB1',
    'PFUB2',
];

export const spriteNames: string[] = [
    'TROO', 'SHTG', 'PUNG', 'PISG', 'PISF', 'SHTF', 'SHT2', 'CHGG', 'CHGF', 'MISG', 'MISF', 'SAWG', 'PLSG',
    'PLSF', 'BFGG', 'BFGF', 'BLUD', 'PUFF', 'BAL1', 'BAL2', 'PLSS', 'PLSE', 'MISL', 'BFS1', 'BFE1', 'BFE2',
    'TFOG', 'IFOG', 'PLAY', 'POSS', 'SPOS', 'VILE', 'FIRE', 'FATB', 'FBXP', 'SKEL', 'MANF', 'FATT', 'CPOS',
    'SARG', 'HEAD', 'BAL7', 'BOSS', 'BOS2', 'SKUL', 'SPID', 'BSPI', 'APLS', 'APBX', 'CYBR', 'PAIN', 'SSWV',
    'KEEN', 'BBRN', 'BOSF', 'ARM1', 'ARM2', 'BAR1', 'BEXP', 'FCAN', 'BON1', 'BON2', 'BKEY', 'RKEY', 'YKEY',
    'BSKU', 'RSKU', 'YSKU', 'STIM', 'MEDI', 'SOUL', 'PINV', 'PSTR', 'PINS', 'MEGAFGA', 'SUIT', 'PMAP', 'PVIS',
    'CLIP', 'AMMO', 'ROCK', 'BROK', 'CELL', 'CELP', 'SHEL', 'SBOX', 'BPAK', 'BFUG', 'MGUN', 'CSAW', 'LAUN',
    'PLAS', 'SHOT', 'SGN2', 'COLU', 'SMT2', 'GOR1', 'POL2', 'POL5', 'POL4', 'POL3', 'POL1', 'POL6', 'GOR2',
    'GOR3', 'GOR4', 'GOR5', 'SMIT', 'COL1', 'COL2', 'COL3', 'COL4', 'CAND', 'CBRA', 'COL6', 'TRE1', 'TRE2',
    'ELEC', 'CEYE', 'FSKU', 'COL5', 'TBLU', 'TGRN', 'TRED', 'SMBT', 'SMGT', 'SMRT', 'HDB1', 'HDB2', 'HDB3',
    'HDB4', 'HDB5', 'HDB6', 'POB1', 'POB2', 'BRS1', 'TLMP', 'TLP2',
];

export const specialTextures: string[] = [
    '_', 'SKY4', 'SW1BRCOM', 'SW2BRCOM', 'SW1BRN1', 'SW2BRN1', 'SW1BRN2', 'SW2BRN2', 'SW1BRNGN', 'SW2BRNGN',
    'SW1BROWN', 'SW2BROWN', 'SW1COMM', 'SW2COMM', 'SW1COMP', 'SW2COMP', 'SW1DIRT', 'SW2DIRT', 'SW1EXIT',
    'SW2EXIT', 'SW1GRAY', 'SW2GRAY', 'SW1GRAY1', 'SW2GRAY1', 'SW1METAL', 'SW2METAL', 'SW1PIPE', 'SW2PIPE',
    'SW1SLAD', 'SW2SLAD', 'SW1STON2', 'SW2STON2', 'SW1STARG', 'SW2STARG', 'SW1STON1', 'SW2STON1', 'SW1GARG',
    'SW2GARG', 'SW1HOT', 'SW2HOT', 'SW1BLUE', 'SW2BLUE', 'SW1SATYR', 'SW2SATYR', 'SW1SKIN', 'SW2SKIN',
    'SW1VINE', 'SW2VINE', 'SW1WOOD', 'SW2WOOD', 'SW1PANEL', 'SW2PANEL', 'SW1ROCK', 'SW2ROCK', 'SW1MET2',
    'SW2MET2', 'SW1WDMET', 'SW2WDMET', 'SW1BRIK', 'SW2BRIK', 'SW1MOD1', 'SW2MOD1', 'SW1ZIM', 'SW2ZIM',
    'SW1STON6', 'SW2STON6', 'SW1TEK', 'SW2TEK', 'SW1MARB', 'SW2MARB', 'SW1SKULL', 'SW2SKULL', 'SW1STONE',
    'SW2STONE', 'SW1STRTN', 'SW2STRTN', 'SW1CMT', 'SW2CMT', 'SW1GSTON', 'SW2GSTON', 'SW1LION', 'SW2LION',
    'BLODGR1', 'BLODGR2', 'BLODGR3', 'BLODGR4', 'SLADRIP1', 'SLADRIP2', 'SLADRIP3', 'BLODRIP1', 'BLODRIP2',
    'BLODRIP3', 'BLODRIP4', 'FIREWALA', 'FIREWALB', 'FIREWALL', 'GSTFONT1', 'GSTFONT2', 'GSTFONT3',
    'FIRELAV3', 'FIRELAVA', 'FIREMAG1', 'FIREMAG2', 'FIREMAG3', 'FIREBLU1', 'FIREBLU2', 'ROCKRED1',
    'ROCKRED2', 'ROCKRED3', 'BFALL1', 'BFALL2', 'BFALL3', 'BFALL4', 'SFALL1', 'SFALL2', 'SFALL3', 'SFALL4',
    'WFALL1', 'WFALL2', 'WFALL3', 'WFALL4', 'DBRAIN1', 'DBRAIN2', 'DBRAIN3', 'DBRAIN4', 'SKY1', 'SKY2',
    'SKY3',
];

export const specialFlats: string[] = [
    'NUKAGE1', 'NUKAGE2', 'NUKAGE3', 'FWATER1', 'FWATER2', 'FWATER3', 'FWATER4', 'SWATER1', 'SWATER4',
    'LAVA1', 'LAVA2', 'LAVA3', 'LAVA4', 'BLOOD1', 'BLOOD2', 'BLOOD3', 'RROCK05', 'RROCK06', 'RROCK07',
    'RROCK08', 'SLIME01', 'SLIME02', 'SLIME03', 'SLIME04', 'SLIME05', 'SLIME06', 'SLIME07', 'SLIME08',
    'SLIME09', 'SLIME10', 'SLIME11', 'SLIME12', 'F_SKY1',
];

export const vpatchNames: string[] = [
    '', 'AMMNUM0', 'AMMNUM1', 'AMMNUM2', 'AMMNUM3', 'AMMNUM4', 'AMMNUM5', 'AMMNUM6', 'AMMNUM7', 'AMMNUM8',
    'AMMNUM9', 'M_LOADG', 'M_LSLEFT', 'M_LSCNTR', 'M_LSRGHT', 'M_SVOL', 'M_SKILL', 'M_DOOM', 'M_NEWG',
    'M_THERML', 'M_THERMM', 'M_THERMO', 'M_THERMR', 'M_EPISOD', 'M_OPTTTL', 'M_MSGON', 'M_MSGOFF', 'M_NGAME',
    'M_OPTION', 'M_SAVEG', 'M_RDTHIS', 'M_QUITG', 'M_EPI1', 'M_EPI2', 'M_EPI3', 'M_EPI4', 'M_JKILL',
    'M_ROUGH', 'M_HURT', 'M_ULTRA', 'M_NMARE', 'M_ENDGAM', 'M_MESSG', 'M_DETAIL', 'M_SCRNSZ', 'M_MSENS',
    'M_SFXVOL', 'M_MUSVOL', 'M_SKULL1', 'M_SKULL2', 'M_PAUSE', 'STTMINUS', 'STFST00', 'STFST01', 'STFST02',
    'STFTR00', 'STFTL00', 'STFOUCH0', 'STFEVL0', 'STFKILL0', 'STFST10', 'STFST11', 'STFST12', 'STFTR10',
    'STFTL10', 'STFOUCH1', 'STFEVL1', 'STFKILL1', 'STFST20', 'STFST21', 'STFST22', 'STFTR20', 'STFTL20',
    'STFOUCH2', 'STFEVL2', 'STFKILL2', 'STFST30', 'STFST31', 'STFST32', 'STFTR30', 'STFTL30', 'STFOUCH3',
    'STFEVL3', 'STFKILL3', 'STFST40', 'STFST41', 'STFST42', 'STFTR40', 'STFTL40', 'STFOUCH4', 'STFEVL4',
    'STFKILL4', 'STFGOD0', 'STFDEAD0', 'STFB0', 'STFB1', 'STFB2', 'STFB3', 'STTNUM0', 'STTNUM1', 'STTNUM2',
    'STTNUM3', 'STTNUM4', 'STTNUM5', 'STTNUM6', 'STTNUM7', 'STTNUM8', 'STTNUM9', 'STTPRCNT', 'STYSNUM0',
    'STYSNUM1', 'STYSNUM2', 'STYSNUM3', 'STYSNUM4', 'STYSNUM5', 'STYSNUM6', 'STYSNUM7', 'STYSNUM8',
    'STYSNUM9', 'STGNUM0', 'STGNUM1', 'STGNUM2', 'STGNUM3', 'STGNUM4', 'STGNUM5', 'STGNUM6', 'STGNUM7',
    'STGNUM8', 'STGNUM9', 'STKEYS0', 'STKEYS1', 'STKEYS2', 'STKEYS3', 'STKEYS4', 'STKEYS5', 'STARMS', 'STBAR',
    'WINUM0', 'WINUM1', 'WINUM2', 'WINUM3', 'WINUM4', 'WINUM5', 'WINUM6', 'WINUM7', 'WINUM8', 'WINUM9',
    'WIMINUS', 'WIPCNT', 'WIF', 'WIENTER', 'WIOSTK', 'WIOSTS', 'WISCRT2', 'WIOSTI', 'WIFRGS', 'WICOLON',
    'WITIME', 'WISUCKS', 'WIPAR', 'WIKILRS', 'WIVCTMS', 'WIMSTT', 'WIURH0', 'WIURH1', 'WISPLAT', 'WIBP0',
    'WIBP1', 'WIBP2', 'WIBP3', 'STPB0', 'STPB1', 'STPB2', 'STPB3', 'M_GAME', 'M_HOST', 'M_JOIN', 'M_NAME',
    'M_NETWK', 'M_DTHMCH', 'M_TWO', 'STCFN033', 'STCFN034', 'STCFN035', 'STCFN036', 'STCFN037', 'STCFN038',
    'STCFN039', 'STCFN040', 'STCFN041', 'STCFN042', 'STCFN043', 'STCFN044', 'STCFN045', 'STCFN046',
    'STCFN047', 'STCFN048', 'STCFN049', 'STCFN050', 'STCFN051', 'STCFN052', 'STCFN053', 'STCFN054',
    'STCFN055', 'STCFN056', 'STCFN057', 'STCFN058', 'STCFN059', 'STCFN060', 'STCFN061', 'STCFN062',
    'STCFN063', 'STCFN064', 'STCFN065', 'STCFN066', 'STCFN067', 'STCFN068', 'STCFN069', 'STCFN070',
    'STCFN071', 'STCFN072', 'STCFN073', 'STCFN074', 'STCFN075', 'STCFN076', 'STCFN077', 'STCFN078',
    'STCFN079', 'STCFN080', 'STCFN081', 'STCFN082', 'STCFN083', 'STCFN084', 'STCFN085', 'STCFN086',
    'STCFN087', 'STCFN088', 'STCFN089', 'STCFN090', 'STCFN091', 'STCFN092', 'STCFN093', 'STCFN094',
    'STCFN095', 'WILV00', 'WILV01', 'WILV02', 'WILV03', 'WILV04', 'WILV05', 'WILV06', 'WILV07', 'WILV08',
    'WILV10', 'WILV11', 'WILV12', 'WILV13', 'WILV14', 'WILV15', 'WILV16', 'WILV17', 'WILV18', 'WILV20',
    'WILV21', 'WILV22', 'WILV23', 'WILV24', 'WILV25', 'WILV26', 'WILV27', 'WILV28', 'WILV30', 'WILV31',
    'WILV32', 'WILV33', 'WILV34', 'WILV35', 'WILV36', 'WILV37', 'WILV38', 'CWILV00', 'CWILV01', 'CWILV02',
    'CWILV03', 'CWILV04', 'CWILV05', 'CWILV06', 'CWILV07', 'CWILV08', 'CWILV09', 'CWILV10', 'CWILV11',
    'CWILV12', 'CWILV13', 'CWILV14', 'CWILV15', 'CWILV16', 'CWILV17', 'CWILV18', 'CWILV19', 'CWILV20',
    'CWILV21', 'CWILV22', 'CWILV23', 'CWILV24', 'CWILV25', 'CWILV26', 'CWILV27', 'CWILV28', 'CWILV29',
    'CWILV30', 'CWILV31', 'CWILV32', 'CWILV33', 'CWILV34', 'CWILV35', 'CWILV36', 'CWILV37', 'CWILV38',
    'WIA00000', 'WIA00001', 'WIA00002', 'WIA00100', 'WIA00101', 'WIA00102', 'WIA00200', 'WIA00201',
    'WIA00202', 'WIA00300', 'WIA00301', 'WIA00302', 'WIA00400', 'WIA00401', 'WIA00402', 'WIA00500',
    'WIA00501', 'WIA00502', 'WIA00600', 'WIA00601', 'WIA00602', 'WIA00700', 'WIA00701', 'WIA00702',
    'WIA00800', 'WIA00801', 'WIA00802', 'WIA00900', 'WIA00901', 'WIA00902', 'WIA10000', 'WIA10100',
    'WIA10200', 'WIA10300', 'WIA10400', 'WIA10500', 'WIA10600', 'WIA10700', 'WIA10701', 'WIA10702',
    'WIA20000', 'WIA20001', 'WIA20002', 'WIA20100', 'WIA20101', 'WIA20102', 'WIA20200', 'WIA20201',
    'WIA20202', 'WIA20300', 'WIA20301', 'WIA20302', 'WIA20400', 'WIA20401', 'WIA20402', 'WIA20500',
    'WIA20501', 'WIA20502', 'END0', 'END1', 'END2', 'END3', 'END4', 'END5', 'END6',
];

export const musicLumpnames = new Set<string>([
    'd_e1m1', 'd_e1m2', 'd_e1m3', 'd_e1m4', 'd_e1m5', 'd_e1m6', 'd_e1m7', 'd_e1m8', 'd_e1m9', 'd_e2m1',
    'd_e2m2', 'd_e2m3', 'd_e2m4', 'd_e2m5', 'd_e2m6', 'd_e2m7', 'd_e2m8', 'd_e2m9', 'd_e3m1', 'd_e3m2',
    'd_e3m3', 'd_e3m4', 'd_e3m5', 'd_e3m6', 'd_e3m7', 'd_e3m8', 'd_e3m9', 'd_inter', 'd_intro', 'd_bunny',
    'd_victor', 'd_introa', 'd_runnin', 'd_stalks', 'd_countd', 'd_betwee', 'd_doom', 'd_the_da', 'd_shawn',
    'd_ddtblu', 'd_in_cit', 'd_dead', 'd_stlks2', 'd_theda2', 'd_doom2', 'd_ddtbl2', 'd_runni2', 'd_dead2',
    'd_stlks3', 'd_romero', 'd_shawn2', 'd_messag', 'd_count2', 'd_ddtbl3', 'd_ampie', 'd_theda3', 'd_adrian',
    'd_messg2', 'd_romer2', 'd_tense', 'd_shawn3', 'd_openin', 'd_evil', 'd_ultima', 'd_read_m', 'd_dm2ttl',
    'd_dm2int',
]);

export const sfxLumpnames = new Set<string>([
    'dspistol', 'dsshotgn', 'dssgcock', 'dsdshtgn', 'dsdbopn', 'dsdbcls', 'dsdbload', 'dsplasma', 'dsbfg',
    'dssawup', 'dssawidl', 'dssawful', 'dssawhit', 'dsrlaunc', 'dsrxplod', 'dsfirsht', 'dsfirxpl', 'dspstart',
    'dspstop', 'dsdoropn', 'dsdorcls', 'dsstnmov', 'dsswtchn', 'dsswtchx', 'dsplpain', 'dsdmpain', 'dspopain',
    'dsvipain', 'dsmnpain', 'dspepain', 'dsslop', 'dsitemup', 'dswpnup', 'dsoof', 'dstelept', 'dsposit1',
    'dsposit2', 'dsposit3', 'dsbgsit1', 'dsbgsit2', 'dssgtsit', 'dscacsit', 'dsbrssit', 'dscybsit',
    'dsspisit', 'dsbspsit', 'dskntsit', 'dsvilsit', 'dsmansit', 'dspesit', 'dssklatk', 'dssgtatk', 'dsskepch',
    'dsvilatk', 'dsclaw', 'dsskeswg', 'dspldeth', 'dspdiehi', 'dspodth1', 'dspodth2', 'dspodth3', 'dsbgdth1',
    'dsbgdth2', 'dssgtdth', 'dscacdth', 'dsskldth', 'dsbrsdth', 'dscybdth', 'dsspidth', 'dsbspdth',
    'dsvildth', 'dskntdth', 'dspedth', 'dsskedth', 'dsposact', 'dsbgact', 'dsdmact', 'dsbspact', 'dsbspwlk',
    'dsvilact', 'dsnoway', 'dsbarexp', 'dspunch', 'dshoof', 'dsmetal', 'dschgun', 'dstink', 'dsbdopn',
    'dsbdcls', 'dsitmbk', 'dsflame', 'dsflamst', 'dsgetpow', 'dsbospit', 'dsboscub', 'dsbossit', 'dsbospn',
    'dsbosdth', 'dsmanatk', 'dsmandth', 'dssssit', 'dsssdth', 'dskeenpn', 'dskeendt', 'dsskeact', 'dsskesit',
    'dsskeatk', 'dsradio',
]);
