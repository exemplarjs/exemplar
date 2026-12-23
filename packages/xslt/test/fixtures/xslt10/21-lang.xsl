<?xml version="1.0"?>
<!-- The lang() function against xml:lang on the element and its ancestors. -->
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
  <xsl:output method="text"/>
  <xsl:template match="/">
    <xsl:for-each select="//para">
      <xsl:value-of select="concat(lang('en'), ' ', lang('fr'), ' ', lang('EN'), '&#10;')"/>
    </xsl:for-each>
  </xsl:template>
</xsl:stylesheet>
